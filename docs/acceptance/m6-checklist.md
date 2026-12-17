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
| 4   | Open the **Actions** menu (⋯) on Acme's row > **Plan...**: Plan **Free**, How it is paid **None (nothing to pay)**, Active-asset limit `200`, **Save plan** | Saved; **Now in force: Free, up to 200 active assets**; the audit log of the console has `operator.organisation.plan_set` with before and after | |
| 5   | As `owner@acme.example` reload any page | A banner from 90 % (Acme has about 190 active assets): "You are using 190 of 200 active assets on the Free plan." with **See your plan**; add assets until 200 | At 200: "Your plan allows 200 active assets. Retire assets or upgrade." | |
| 6   | **Assets > New asset**, fill in, save | Refused: "Your plan allows 250 active assets. Retire assets or upgrade." with a link to the plans; nothing created | |
| 7   | Open any asset: **Check out** to a person, then **Check in**; **Export** the asset list (CSV); archive one asset | All work at the limit | |
| 8   | **Imports > New import** of a CSV with 3 new assets, dry run, **Import** | Refused before anything is imported, with the same sentence | |
| 9   | **Settings > Plan and billing**: **Upgrade to Pro** | "You are now on the Pro plan."; **Paid by card**; the banner goes once Acme is under 90 % of 2,500 | |
| 10  | **Move to Starter** | If Acme has more than 500 active assets the Starter card warns ("You have N active assets; Starter allows 500.") and the button is off | |
| 11  | Operator console, the **Actions** menu (⋯) on Acme's row > **Plan...**: Plan **Pro**, **Invoiced by us**, Active-asset limit `4000`, tick **SAML single sign-on add-on**, Contract start today, Contract end in 5 days, Note `PO 4711`, **Save plan** | **Now in force: Pro, up to 4,000 active assets** | |
| 12  | As `owner@acme.example`: **Settings > Plan and billing** | **Your plan is managed by your account manager.**, no **Change plan** buttons; **Contract** with the dates; a banner "Your contract ends on ..." | |
| 13  | Run the daily contract job now: `docker compose run --rm --entrypoint node scheduler dist/cli/main.js plans:contract-check` (the scheduler does it once a day), then open Mailpit | One mail per operator "Contract of Acme ... ends in 5 days"; the console's audit log has `operator.organisation.contract_reminder` (by `scheduler`) | |
| 14  | Operator console, the **Actions** menu (⋯) on Acme's row > **Plan...**: Contract end a month ago, **Save plan**; as the owner reload | "Your contract has ended. The Free limits apply until it is renewed."; adding assets refused; everything else works | |
| 15  | Operator console, the **Actions** menu (⋯) on Acme's row > **Plan...**: Plan **Pro**, How it is paid **None**, no override, no dates, **Save plan** | Acme is back on Pro (2,500) as seeded | |
| 16  | Free licences: operator console, the **Actions** menu (⋯) on Globex's row > **Plan...**: **Free**; as a Globex Administrator create licences until the 26th | The 26th is refused: "Your plan allows 25 software licences. ..." | |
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
| 30  | Operator console (a special case only, 0.6.7): **Sign-ups** shows the funnel and the paid but unfinished sign-ups, with nothing to approve. **Organisations**, **Create organisation**: name `Second School`, owner `you+1@example.com` | `Second School` is listed; Mailpit has the owner invitation for `you+1@example.com` | |
| 31  | Back in the app: user menu, **Create an organisation** | **Second School** is listed first with **Join**; **Join** switches to **Second School** as its Administrator (the same password) | |
| 32  | **Switch organisation**; sign out and in | **Switch organisation** lists both; the same password opens both (choose the organisation) | |
| 33  | Sign out; **Sign up** again with `you+1@example.com`, open the link, name `Third School`, **Create organisation**, then **Create on Starter** | Created on **Starter**, **Paid by card** (the placeholder, no payment) | |
| 34  | Send the sign-up form for a fresh email 6 times within a day | The 6th says too many sign-ups today | |
| 35  | Operator console, **Sign-ups**: the funnel card | Counts for sign-ups started, emails verified, organisations created (the app's too), paid checkouts | |
| 36  | Optional: in `.env` set `SIGNUP_ENABLED=false`, `docker compose up -d api`, open `/signup`, then the user menu | "Sign-up is closed. Ask us to create your organisation."; no **Sign up** on the sign-in page and no **Create an organisation** in the user menu; signing in with an unfinished sign-up's email and password says "Email or password is incorrect.". Set it back | |

### Founder decisions to take (ED-77, ED-78)

The recommendations are built; say yes or change them: which features are in which plan (ED-77 question 1), the plans of
the design partners and existing organisations (2), hard or soft limit on paid plans (3), audit retention per plan (4), grace and
reminders (5), the Pro trial (6), no prices shown until you decide them, F-23 (8); a CAPTCHA (ED-78 question 1), the daily limits (2), disposable domains (3), mail to
the operators about approvals (4; moot since 0.6.7, there are no approvals), `SIGNUP_ENABLED` at the launch (5).

## Razorpay test mode (0.6.3)

> **Superseded in 0.7.0** (ED-85): Razorpay Subscriptions, the `RAZORPAY_PLAN_*` settings and `billing:razorpay-sync-plans` are gone; use the section **Payments: providers, renewals and GST invoices (0.7.0)** below. Kept as the record of the 0.6.3 run.

Card plans paid through Razorpay (M6-BILL-01, M6-BILL-03; ED-79; runbook
[razorpay.md](../engineering/razorpay.md); user guide [21](../guides/21-plans-and-billing.md), "Paying with Razorpay").
About 60 minutes. Everything here is in Razorpay's **Test mode**: no real money moves, and the test cards and UPI ids
work only there.

- Written for **version 0.6.3** (unreleased). Before release (AUDIT B.79) the API suite ran against a fake Razorpay
  directly and through PgBouncer, and the opt-in live check passed 17 of 17 against your test account on 2026-12-10.
- Never paste a key or secret into a chat, an issue or a committed file: only into `.env` (not committed) or a
  secret file.

### Set up (once)

1. **Razorpay dashboard, Test mode** (the switch at the top). **Account & Settings > API keys**: generate a test key.
   The key id is public; the **key secret** is shown once: keep it in your password manager.
2. **A public address for the webhook.** Razorpay must reach the API from the internet: use the staging Cloud host, or
   a tunnel to your local API (port 3000, for example Cloudflare Tunnel or ngrok). The webhook URL is
   `https://<api host>/v1/billing/razorpay/webhook`.
3. **Dashboard > Account & Settings > Webhooks > Add new webhook**: the URL above; a **secret** you make up (a long
   random string; keep it); tick these events: `subscription.authenticated`, `subscription.activated`,
   `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`,
   `subscription.completed`, `subscription.paused`, `subscription.resumed`, `subscription.updated`, `payment.failed`.
   Save.
4. In `.env` (next to `docker-compose.yml`): set `PAYMENT_PROVIDER` to `razorpay`, `RAZORPAY_KEY_ID` to the test key
   id, `RAZORPAY_KEY_SECRET` to the key secret and `RAZORPAY_WEBHOOK_SECRET` to the webhook secret. Then
   `docker compose up -d api worker scheduler`.
5. **Test plans** with clearly test-only amounts (these are **not prices**; prices are F-23). First a dry run:
   `docker compose run --rm --entrypoint node scheduler dist/cli/main.js billing:razorpay-sync-plans --starter-monthly 100 --starter-yearly 200 --pro-monthly 300 --pro-yearly 400 --dry-run`,
   then the same without `--dry-run`. It prints four `RAZORPAY_PLAN_*=...` lines: put them in `.env`, then
   `docker compose up -d api worker scheduler` again. (100 paise = 1.00 INR.)

**Razorpay's test details** (from [test card details](https://razorpay.com/docs/payments/payments/test-card-details/)
and [test UPI details](https://razorpay.com/docs/payments/payments/test-upi-details/); check the current list on those
pages, Razorpay changes it): any future expiry date and any CVV; on Razorpay's test bank page an OTP of 4 to 10 digits
succeeds, fewer than 4 fails. For subscriptions Razorpay lists the domestic Visa `4718 6091 0820 4366`; failure cards
such as Visa `4100 2800 0006 0003` (`card_declined`) or `4100 2800 0008 0001` (`insufficient_fund`); UPI ids
`success@razorpay` and `failure@razorpay`. Test-mode card tokens last only 3 days, so a renewal can only be tested
within that time.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| R1  | Sign in as `owner@acme.example`. Operator console, the **Actions** menu (⋯) on Acme's row > **Plan...**: **Free**, **None**, **Save plan**. As the owner open **Settings > Plan and billing** | **Change plan** has **Billing period** **Monthly** / **Yearly**; Starter and Pro show the test amounts ("... a month" with 1.00 INR for Starter, and so on); no placeholder notice | |
| R2  | In `.env` remove `RAZORPAY_PLAN_PRO_YEARLY`, `docker compose up -d api`, choose **Yearly** | Pro says **Prices are not set yet** and cannot be bought. Put the line back and restart | |
| R3  | **Monthly**, **Upgrade to Starter** | The note "Changing plan starts a new subscription today; the unused days of the current one are not refunded."; Razorpay Checkout opens with **Asset Tracker**, "Starter plan, monthly", your name and email | |
| R4  | Close Razorpay's window | "The payment page was closed. Nothing was paid and your plan has not changed."; still Free | |
| R5  | **Upgrade to Starter** again; pay by card `4718 6091 0820 4366`, a future date, any CVV; on the test bank page an OTP of 4+ digits, **Success** | "You are now on the Starter plan."; **Paid by card**; **Card subscription**: **Paid**, **Renews on** a month from today. Razorpay dashboard > Subscriptions: the subscription **Active** | |
| R6  | Organisation audit log (**Settings > Audit log**); operator console audit log | `plan.changed` (provider razorpay, cause checkout); `operator.organisation.plan_checkout` by `razorpay` | |
| R7  | **Invoices** > **Show invoices** | One invoice, **Paid**, the test amount; **View** opens Razorpay's invoice page in a new tab | |
| R8  | Operator console, the **Actions** menu (⋯) on Acme's row > **Plan...** | **Razorpay subscription**: the subscription, **Status at Razorpay** active, Starter monthly, the period end, **Payment verified**; read-only ("Change or refund it on the Razorpay dashboard.") | |
| R9  | UPI: as a Globex Administrator (Globex on Free first, as in R1), **Upgrade to Starter**, pay with UPI id `success@razorpay` | As R5, by UPI | |
| R10 | Failed payment: on another Free organisation, **Upgrade to Starter**, card `4100 2800 0006 0003`, then **Failure** on the test page; then UPI `failure@razorpay` | Razorpay says the payment failed; our page keeps the plan unchanged (Free); nothing in the audit logs | |
| R11 | Failed renewal: Razorpay dashboard, Acme's subscription; if the dashboard offers to make the next charge fail in test mode use it, otherwise skip to R13 (the e2e suite covers it) | Within a minute: **Card subscription** **Payment failed** with **Update the payment method** (opens Razorpay); a banner "The last payment for your plan failed. Your plan keeps working until <7 days>..."; Mailpit: "Plan payment failed" to the Administrators; audit `plan.payment_failed` | |
| R12 | **Update the payment method**, pay with the success card | **Paid** again, the banner gone; operator audit `operator.organisation.plan_payment` (recovered) | |
| R13 | **Change plan**: **Upgrade to Pro**, **Yearly**, pay with the success card | "You are now on the Pro plan."; **Card subscription** Pro yearly; Razorpay dashboard: the old Starter subscription **Cancelled**, the new one **Active**; no refund of the unused days | |
| R14 | **Cancel subscription**, confirm | "The subscription is cancelled. Your plan stays until the end of the paid period."; **Ends on** the period end; Razorpay dashboard: cancel at cycle end; audit `plan.subscription_cancelled` | |
| R15 | Sign-up on a paid plan: sign up with `you+5@example.com`, confirm the link and the password; create `Paid School`; when it says **You already have a Free organisation** (or by signing in as an existing owner and **Create an organisation**), **Create on Starter** | "Choosing a plan opens the payment page..."; Razorpay Checkout opens; close it: "Nothing was paid and nothing was created."; again, pay with the success card: the organisation is created on **Starter**, **Paid by card**, you are signed in (or switched) | |
| R16 | Webhook signature: `curl -i -X POST https://<api host>/v1/billing/razorpay/webhook -H "Content-Type: application/json" -H "X-Razorpay-Signature: 00" -d "{}"` | `400`, "The payment could not be verified, so nothing was changed. ..."; nothing changes | |
| R17 | Webhook replay: Razorpay dashboard > Webhooks > your webhook: the deliveries are `200`. If a delivery can be resent, resend one. Then `docker compose exec postgres psql -U postgres -d app -c "select event, outcome, received_at from identity.billing_event order by received_at desc limit 20"` | Each event once; a resent one changes nothing (no second audit entry) | |
| R18 | Optional (the e2e suite covers it, B.79): soft limit. On an organisation on Starter paid by card (R9's Globex), import a CSV that takes it past 500 active assets (for example 510) | Over 500: adding still works, with "Your organisation is over the 500 active assets of the Starter plan. You can add up to 600 until <date>; ..."; at 600 refused | |
| R19 | Clean up: Razorpay dashboard, cancel the test subscriptions left; in `.env` set `PAYMENT_PROVIDER=fake` (or remove the Razorpay lines) and restart | Back to the placeholder checkout | |

### Founder decisions to take (ED-79)

The recommendations are built; say yes or change them: prices and running the sync in live mode (question 1), no
proration on Change plan (2), 7 days of grace after a failed payment (3), the GST settings in Razorpay before live mode
(4), paid but unfinished sign-ups checked weekly in the dashboard (5), the soft-limit numbers 30 days and 20 % (6),
international cards and UPI AutoPay limits (7), 10-year subscriptions (8).

## Payments: providers, renewals and GST invoices (0.7.0)

ED-85, plan decision 36. On the local stack the built-in fake provider takes no money; with Razorpay test keys add a
Razorpay provider in the console first.

| #   | Do | Expected | OK? |
| --- | --- | --- | --- |
| P1  | Operator console > **Payment providers** > **Add provider** > Razorpay; your test key id, key secret, a webhook secret; your authenticator code | Saved **disabled**; the secrets show as `•••• last4` only; the webhook URL is shown | |
| P2  | Set that webhook URL and secret on the Razorpay **test** dashboard (razorpay.md section 2); **Actions > Test connection**, then **Enable** | Test passes; the provider is **Enabled**; the audit log lists each step without any key | |
| P3  | **Routing rules**: add the provider for INR, Save | The rule is listed; checkouts now go through it | |
| P4  | **Actions > Remove** on the enabled provider after P6 | Refused: "still used by 1 subscription(s) ..."; **Disable** instead works | |
| P5  | In the app, Settings > Plan and billing > **Billing details**: your test organisation's details with a state and a mobile number; Save. Try a wrong GSTIN | Saved; a wrong GSTIN is refused | |
| P6  | **Upgrade to Starter** (monthly), pay in Razorpay Checkout with a test card, approve the mandate | The plan is Starter; "Renews on ..." with the amount incl. GST and "Paid with ..."; an invoice email; **Show invoices** lists AT/.../00001 with CGST + SGST (or IGST for another state); **PDF** downloads it | |
| P7  | The 0.6.x test subscriptions on the Razorpay test dashboard | Cancel them (they are no longer used) | |
| P8  | Choose **Starter yearly** on a second test organisation | Paid; the summary later shows **Approve your renewal** 7 days before the renewal (above INR 15,000) instead of a debit | |
| P9  | Operator console > the organisation's **Plan** | "Paid through Razorpay ..." with the status and the next renewal | |

### Founder decisions to take (ED-85)

1. Supplier details, SAC 998314 and 18 %, LUT (FOUNDER-TODO). 2. Price changes in code with 30 days' notice. 3. 48 h /
7 days / retries 48 h, 72 h / 7 days' grace. 4.-8. as in ED-85.

## Delete my account (0.6.5)

Delete my account on the web and the phone, the cancel link, "all my logins", the only Administrator, an
Administrator's Delete account and the public page (M6-MOBL-02; ED-80; user guide
[23](../guides/23-delete-your-account.md)). About 30 minutes.

- Written for **version 0.6.5** (unreleased). Before release (AUDIT B.81) the whole API suite ran directly and through
  PgBouncer, with the new account deletion suite (the erasure by the scheduler's job included).
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0580 runs by itself). Mails
  arrive in Mailpit (http://localhost:8025). The erasure runs 7 days after a deletion; step D9 makes one due at once.
- Use test people you create for this (step D1): a deletion cannot be undone after the erasure.

| Date | Tester | Browser | Phone |
| ---- | ------ | ------- | ----- |
|      |        |         |       |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| D1  | Sign in as `owner@acme.example`. **Settings > Users > Invite user**: `del1@example.com` and `del2@example.com` (Viewer), `del3@example.com` (Viewer). Accept each invitation from Mailpit with a password you note | Three new active users | |
| D2  | Sign out; open http://localhost:3001/login | No **Delete your account** link on the sign-in page | |
| D3  | Open http://localhost:3001/delete-account | The public page **Delete your Asset Tracker account** without signing in: how (app, web, email), what is deleted, what is kept, how long it takes, the draft notice | |
| D4  | Sign in as `owner@acme.example`, open the menu under your name > **Security** > **Delete my account...** | **Delete my account**: "You are the only Administrator of Acme..." with **Open Users** and **Open Data export**; no password field | |
| D5  | Sign in as `del1@example.com` > **Security** > **Delete my account...**. Type a wrong password and your email, press **Delete my account** | "The password or code is incorrect." | |
| D6  | Type the right password, type the email, press **Delete my account** | **Your account is being deleted**, the date 7 days ahead. Mailpit: "Your Asset Tracker account in Acme is being deleted" with **Cancel the deletion**. Signing in as `del1` fails | |
| D7  | As `owner@acme.example`: the bell | "User del1 deleted their account ... 0 item(s) are still checked out to them" (and an email). **Settings > Users**: del1 **Deactivated**; **Settings > Audit log**: `user.deletion_requested` | |
| D8  | Open del1's email and press **Cancel the deletion**, then **Cancel the deletion** on the page | "Your account in Acme is active again"; signing in as `del1` works again. Pressing the link again: "This link does not work" | |
| D9  | Optional (the e2e suite covers the erasure, B.81): delete `del1` again; then `docker compose exec postgres psql -U postgres -d app -c "update identity.account_deletion set erase_after = now() where status = 'scheduled'"` and wait for the scheduler's hourly run (or restart the scheduler) | **Settings > Users** (Include archived): del1 is **Erased person**, `erased-...@erased.invalid`; the audit log still shows the deletion | |
| D10 | Phone (Expo Go): sign in as `del2@example.com`. **Me** > **Delete my account** | A sheet: what is deleted, what is kept, **Password**, **Delete my account**, **Keep my account** | |
| D11 | Turn on airplane mode, type the password, **Delete my account** | "No connection to the server. Deleting your account needs a connection."; nothing queued | |
| D12 | Airplane mode off, **Delete my account** | "Your account is being deleted" with the date; **Done** signs the phone out to **Sign in**; the web's Users shows del2 **Deactivated** | |
| D13 | Phone: Me > About > **Deleting your account** | The public page opens in the browser | |
| D14 | As `owner@acme.example`: **Settings > Users** > del3's **...** > **Delete account** > **Delete account** | "The account of User del3 is switched off. Its personal data is erased on ..."; del3 **Deactivated**; del3's email has no cancel link | |
| D15 | del3's **...** > **Cancel account deletion** > **Cancel deletion** | "The deletion of User del3 is cancelled."; del3 **Active** and can sign in | |
| D16 | Optional, two organisations: an email with logins in Acme and Globex (the multi-organisation account of guide 7, or invite one). Signed in to Acme > **Delete my account...**: tick **Also delete my accounts in other organisations with this email**, delete | Mailpit: "Confirm deleting your Asset Tracker account in Globex"; the Globex login still works until the link is used; the link asks its code if it has one, then "Your account in Globex is being deleted" | |

### Founder decisions to take (ED-80)

The recommendations are built; say yes or change them: 7 days before the erasure (question 1), closing an
organisation through support for now (2), the organisation's data export archives deleted with an erasure (3), the
Administrators' notification naming the person (4), the support mailbox and the final page URL with the lawyer's text
(5), the person may delete their own login (6), 72-hour confirmation links (7), backups in the privacy policy (8).

## Plan limits (0.6.6)

Storage, audit retention, imports and exports per plan; the redesigned Settings > Plan and billing; the operator's
overrides; paid but unfinished sign-ups (M6-TOPS-03, M6-BILL-03; ED-81; user guide
[21](../guides/21-plans-and-billing.md)). About 30 minutes.

- Written for **version 0.6.6** (unreleased). Before release (AUDIT B.82) the whole API suite ran directly and through
  PgBouncer with the new plan limits suite, and the web's mock suite with the redesigned page.
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0600 runs by itself). Mails
  arrive in Mailpit (http://localhost:8025). The demo organisations are on Pro (50 GB, 36 months).
- Steps L5-L8 need an operator account (`cli operator:create`, as for the 0.6.1 checklist).
## Support console (0.6.6)

The customer grants support access, an operator starts a support session, read-only and the deny-list, everything
audited, revoke and expiry (M6-TOPS-04; ED-82; user guide [24](../guides/24-let-support-look-in.md); runbook
[operator-console.md](../engineering/operator-console.md) section 9). About 25 minutes.

- Written for **version 0.6.6** (unreleased). Before release (AUDIT B.83) the whole API suite ran directly and through
  PgBouncer, with the support suites (read-only checked on every write operation of the contract, the deny-list on
  every denied one, one organisation's session against the other organisation).
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0620 runs by itself). Mails
  arrive in Mailpit (http://localhost:8025).
- You need an operator account with its authenticator (runbook section 2, `operator:create`) and the demo
  organisation's Administrator `owner@acme.example`. Use **two browser profiles** (or a private window): one for the
  customer, one for the operator; the support cookie takes over the customer's sign-in in the browser it is set in.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| L1  | Sign in as `owner@acme.example`, open **Settings > Plan and billing** at full width, then narrow the window to a phone's width | One width for the whole page: the summary card (Pro, how it is paid, renewal or contract), the **Usage** card (active assets, **Files and photos** with a bar, licences, users side by side; the API rate and "Audit log kept for 36 months" under them), **Change plan** with the Pro card highlighted; no "What your plan includes". On a phone: one column, no sideways scroll | |
| L2  | With Razorpay test mode (the 0.6.3 section), a Starter plan with a price set | The summary shows the price without ".00" (for example "₹3,499 a month"), **Show invoices** opens the invoices inside the card | |
| L3  | **Settings > Audit log** > the retention panel | "Your Pro plan keeps the audit log for at most 36 months"; every choice available | |
| L4  | In the operator console (http://localhost:3001/operator) > **Create organisation** (a test one, its owner invited to an address you can read in Mailpit); then its row's **Actions** menu (⋯) > **Plan...**: Free, storage limit empty | The dialog shows the files used and the limit (1 GB) and the audit retention in force | |
| L5  | As that organisation's owner: **Settings > Audit log** retention | "Your Free plan keeps the audit log for at most 1 month"; 3 months and longer greyed out "(available on Starter)", 36 "(available on Pro)" | |
| L6  | In the operator console set that organisation's storage limit to **0.01** GB (about 10 MB). As its owner, add photos or documents of a few MB each to an asset | Past 90 % the banner and **Files and photos** on the plan page warn | |
| L7  | Keep adding until one no longer fits | Refused: "Your plan includes 10.2 MB of files. Delete files or upgrade." with **See the plans**; opening, downloading and deleting the files already there still works, and after deleting one a new upload fits again | |
| L8  | Operator console > **Sign-ups** | **Paid but unfinished sign-ups** (empty, or test ones from Razorpay test mode: a paid sign-up never finished is cancelled and refunded after 7 days, the person gets an email; a refund Razorpay refused shows **Mark refunded**) | |
| L9  | Optional (the e2e suite covers it, B.82): an organisation on Free with audit entries older than a month gets, from the first night after the update, the notification "Your audit log will be kept for 1 month from ..." (and an email), the banner says so; nothing is deleted before that date | | |

| L10 | Over the storage (founder 2026-12-10): in the operator console set a test organisation's storage limit lower than what it stores, then run the nightly `plan.limits-check` (or wait for it) | The banner and **Files and photos** say "Over your plan's file storage since (today): ..." with **Data export** and **Plan and billing** links; the owner gets one email "Your organisation is over its file storage" (nothing is deleted, how to fix it, the data export) and a bell notification; running the check again the same month sends nothing; deleting files until under the limit and running it again clears the banner | |

### Founder decisions to take (ED-81)

The recommendations are built; say yes or change them: storage Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by
agreement (question 1); full data exports and list exports never count (2); the plan sets the longest audit retention,
Free 1 month, Starter 12, Pro 36 (3); 30 days' notice before a shorter retention (4); existing Free and Starter
organisations get that notice from this release, so give the design partners their plan first (5); the import and
export quotas (6); refunding paid but unfinished sign-ups automatically after 7 days (7); nothing deleted when storage
is over a smaller plan's limit (8; answered 2026-12-10: reminders now, and after 12 months over the oldest files are
removed, with warnings at 30 and 7 days and a data export offered; the removal is M6-TOPS-05, not built, and the Terms
of Service must say it).
| S1  | Operator profile: sign in at http://localhost:3001/operator | Acme's row: Support access **None**; its **Actions** menu (⋯) has no **Start support session...** | |
| S2  | Customer profile: sign in as `owner@acme.example`, **Settings > Support access** | "Support access is off. Nobody from the Asset Tracker team can look into your organisation."; the list of what support can and can never do; **24 hours** and **Read-only (recommended)** chosen | |
| S3  | Type the note `HD-1 labels`, press **Grant support access** | "Support access is on until ..." (24 hours ahead), Read-only, the note; **Earlier grants** shows it Active; Settings > Audit log: `support.access.granted` | |
| S4  | Operator: reload | Acme's row: a calm badge **Read-only** with **until ...** under it (the time when it ends today, else the date; no year this year); hover or Tab to it: "Support access granted until ... (Read-only)" and "Note: HD-1 labels"; its **Actions** menu (⋯) starts with **Start support session...** | |
| S5  | **Actions** (⋯) > **Start support session...**; type a reason, a wrong code, **Start session** | "The authenticator code is wrong or was already used." Nothing started | |
| S6  | The right code, **Start session** | The customer's app opens with a banner "Support session for Acme ... by <you> — read-only — ends at ..." (at most an hour from now) and **End session**; no bell; the user menu has no Security or Switch organisation | |
| S7  | Customer profile: the bell and Mailpit | A notification and an email to the Administrators: who started a support session, the reason, until when | |
| S8  | Operator in support mode: open an asset, press **Edit**, change the name, **Save** | "This is a read-only support session: nothing was changed." The asset is unchanged | |
| S9  | Open http://localhost:3001/settings/api-keys and http://localhost:3001/settings/audit-log | Not in the settings menu; opening them directly shows no access ("A support session cannot do this." or the no-access page) | |
| S10 | Press **End session** | Back at the operator console; the **Support sessions** list shows the session Ended | |
| S11 | Customer profile: **Settings > Support access** > **Support sessions** > **Show activity** | Every page the operator opened (`GET ...`), the refused edit (**Refused (support-read-only)**), the start and the end | |
| S12 | Customer: **Grant support access** again with **Allow changes** (read the warning) and **Replace grant**. Operator: start a session, rename an asset, save | Saved. The asset's history and the audit log show "<you> (support)" with the **Support** badge | |
| S13 | While that session is open, customer: **Revoke support access** > confirm. Operator: click any link | "The support session ended" with **Back to the operator console**; Acme shows Support access **None** again | |
| S14 | Optional (the e2e suite covers expiry, B.83): grant for **1 hour** and come back after it | Acme shows Support access **None**; within 5 minutes more the grant is **Expired** and the audit log has `support.access.expired` | |
| S15 | Operator console: **Audit log** | `operator.support.session_started` (also the failed one of S5), `operator.support.request` entries and `operator.support.session_ended` | |
| S16 | Phone (Expo Go), signed in as `owner@acme.example` while a support session is open | The phone works as before; there is no support mode in the app | |

### Founder decisions to take (ED-82)

The recommendations are built; say yes or change them: 24 hours by default (question 1), read-only by default with
"Allow changes" by choice (2), a reason required (3), the Administrators emailed (4), one hour per session (5), a
separate support principal rather than signing in as a customer (6), the deny-list (7), no audit log screen for
support (8), one grant at a time (9), no SSO for our staff until a vendor is chosen (10), no support mode on the phone
(11).

## Help and support (0.6.7)

Help and support in the user menu and on the phone's Me tab, Contact support with its reference and the two emails,
the way to Settings > Support access (M6-TOPS-06; ED-83; user guide [25](../guides/25-get-help.md)). About 10 minutes.

- Written for **version 0.6.7** (unreleased). Before release (AUDIT B.85) the whole API suite ran directly and through
  PgBouncer with the Contact support suite (the two emails, `422`, `429`, an API key and a support session refused, two
  organisations kept apart).
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0660 runs by itself). Mails
  arrive in Mailpit (http://localhost:8025); in development the support team's copy goes to `SUPPORT_EMAIL`
  (`support@assettrack.com` unless you set it in `.env`), which Mailpit also catches.

| Date | Tester | Browser / phone |
| ---- | ------ | --------------- |
|      |        |                 |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| H1  | Sign in as `owner@acme.example`, open the user menu (the person icon, top right) | **Help and support** between Notification settings and Keyboard shortcuts | |
| H2  | Press **Help and support** | The page **Help and support**: Contact support, **Email us** with `support@assettrack.com` (a mail link), **If we need to look into your data** with **Open Settings > Support access**, **Guides** with the titles only (they are not online yet) | |
| H3  | Type `Help me` in **Message** and press **Send message** | "Write at least 10 characters." under the field; nothing sent | |
| H4  | Choose **Something is not working**, write a real sentence, **Send message** | "We received your message SR-XXXXXXXX" and "We reply by email to owner@acme.example"; a toast with the reference | |
| H5  | Mailpit | Two emails: to the support address "[SR-...] Something is not working from Acme ..." with the organisation (name, slug, id), you, your roles, the plan, app version "web", the browser, and your message as you wrote it; to you "We received your message SR-..." with a copy. No password, token or IP address in either | |
| H6  | **Send another message** four more times (any text), then a sixth | The sixth: "You have sent several messages in the last hour. Try again later, or email us at ..." | |
| H7  | **Open Settings > Support access** | Settings > Support access opens | |
| H8  | Sign in as a Viewer (`viewer@acme.example`), **Help and support** | "Only an Administrator can grant it: if support asks, ask your Administrator."; no Settings link; the form works | |
| H9  | Phone (Expo Go): **Me** > **Help and support** | The address (tapping opens the mail app), the same form, "You may reply to" your email, and the text about support access (web app only); sending shows "Sent: SR-..." and the confirmation email arrives | |
| H10 | Optional: in a support session (the Support console section), open the user menu | No **Help and support** item (the page at `/help` says Contact support is for the organisation's people) | |

### Founder decisions to take (ED-83)

The recommendations are built; say yes or change them: a shared mailbox first, a help desk (Zoho Desk or Freshdesk)
later (question 1); `support@<your domain>` once decided (2); every signed-in person may write, never an API key or a
support session (3); four subjects (4); 5 messages per person an hour (5); what the email to support contains (6); a
confirmation to the person (7); the messages kept in the organisation and in its data export (8); no list in the
operator console yet (9); guide titles until they are published (10).

## Help and support follow-ups (0.6.8)

SAML "coming soon" on the plan lines, the guides linked to the website, and the operator console's **Support requests**
(ED-83, ED-58 and ED-77 amendments of 2026-12-11; runbook [operator-console.md](../engineering/operator-console.md)
section 7a). About 10 minutes.

- Written for **version 0.6.8** (unreleased). Before release (AUDIT B.89) the whole API suite ran directly and through
  PgBouncer with the Support requests suite (the copy written with each message, filters, pages, operator only, the
  database roles, the backfill, an erased person's copies gone, the worker's mail).
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0700 runs by itself and copies
  the messages already sent). For the guide links run the website too: `pnpm --filter @assettracker/site dev` (port
  3005).

| Date | Tester | Browser / phone |
| ---- | ------ | --------------- |
|      |        |                 |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| F1  | Sign in as `owner@acme.example`, **Settings > Plan and billing** > **Change plan** | Pro: "SAML single sign-on as an add-on (coming soon)"; Enterprise: "SAML single sign-on included (coming soon)" | |
| F2  | The website's **Pricing** (http://localhost:3005/pricing/) | Pro and Enterprise list the same SAML lines with "(coming soon)" | |
| F3  | **Help and support** (user menu) > **Guides** | Every guide's title is a link with a small arrow icon; **Print and apply labels** opens http://localhost:3005/help/03-print-and-apply-labels/ in a new tab; **All guides on the website** opens the list | |
| F4  | Phone: **Me** > **Help and support** > **Guides** | The browser opens the website's guides (in Expo Go: `EXPO_PUBLIC_SITE_URL` in `apps/mobile/.env`, else the placeholder address) | |
| F5  | The website's **Contact** page > **Open Help and support in the app** (signed out) | The app's sign-in; after signing in, Help and support | |
| F6  | Send a Contact support message (any text), then sign in to the operator console (http://localhost:3001/operator) and open **Support requests** | The message on top: the reference, the time, Acme Schools (a link), you with your email and roles, the subject and the start of the message | |
| F7  | Press **Read** on it | The drawer: the whole message as written, your roles, the app version ("web") and your browser; **Reply by email** opens a mail to you with the reference in the subject | |
| F8  | **Only this organisation**, then **Subject** > **Billing**, then **Clear filters** | The list narrows to Acme, then to Acme's billing messages (or none), then everything again; the address follows | |
| F9  | Click the organisation's name in a line | Organisations opens searched for that organisation | |
| F10 | Operator Plan dialog of an organisation on Pro | The SAML checkbox says "Not built yet: the add-on is recorded for the contract." | |

## Operator audit log (0.6.7)

The operator console's Audit log in plain words, its filters, a support session's requests in one line, the details
drawer and the CSV export (founder request 2026-12-11; ED-58 amendment; runbook
[operator-console.md](../engineering/operator-console.md) section 7). About 10 minutes.

- Written for **version 0.6.7** (unreleased). Before release (AUDIT B.87) the whole API suite ran directly and through
  PgBouncer with the operator audit suite (filters, grouping across pages, the CSV, no secret in either).
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0680 runs by itself).
- You need an operator account and, for O3-O5, a support session done earlier (the Support console section, step
  with a few pages opened and one change refused while read-only) so the log has support requests.

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| O1  | Operator console (http://localhost:3001/operator) > **Audit log** | Filters (Operator, Organisation, Action, Outcome, From, To, **Group the requests of each support session** ticked) and the list newest first: When and who, Action **in words** ("Signed in", "Suspended organisation", "Changed plan", "Started support session", "Support session ended"...), Organisation, Outcome, **Details**. No `operator.` code in the list | |
| O2  | Sign out, sign in once with a wrong authenticator code, then correctly; back in **Audit log** | "Sign-in failed" (Failed) and "Signed in" (Succeeded) at the top | |
| O3  | Find the support session | One line "Support session by (you) for (organisation): N requests, hh:mm-hh:mm" with "1 refused" (or "All allowed"), between "Started support session" and "Support session ended"; no line per request | |
| O4  | **Show the requests** on that line | The requests below it: "Support viewed assets", "Support viewed the session", "Support was refused (read-only)"...; **Hide the requests** closes them | |
| O5  | Select the refused request (or its **Details**) | A drawer: the time to the second, you, the organisation, Failed, your IP address, request id, browser, `operator.support.request`, and Details: Method PATCH (or POST), Path, Status 403, Refused because `support-read-only`, Session. **Show this support session** filters the log to that session (a chip "Support session ..." with a remove button) | |
| O6  | On an organisation's row in **Organisations**: **Actions** (⋯) > **Plan...**, change the asset limit, **Save**; then **Actions** > **Audit log** | The log with **Organisation** set to it; "Changed plan" on top; its **Details** show a **Changes** table with Before and After (the asset limit, the other fields unchanged) | |
| O7  | **Action** > the list | Choices under Sign-in, Organisations, Plans and billing, Support, Data retention; choosing "Suspended organisation" lists only suspensions; the address bar keeps the filters (reload: same view) | |
| O8  | **Outcome** Failed, then **Export CSV** | A file `operator-audit-(date).csv` opens in Excel / LibreOffice with one line per entry (support requests one by one), the columns Time (UTC), Operator, Action, Outcome, Organisation, IP address, Browser (User agent), Request id, Support session, Method, Path, Status, Details; no password, token or key anywhere | |
| O9  | **Clear filters**; untick **Group the requests of each support session** | Every support request is its own line again | |

## Operator console: find an organisation (0.6.7)

Search, filters, sort and pages of the **Organisations** list, kept in the address (founder 2026-12-11; runbook
[operator-console.md](../engineering/operator-console.md) section 4a). About 10 minutes.

- Written for **version 0.6.7** (unreleased). Before release (AUDIT B.88) the API suite ran directly and through
  PgBouncer with the filter suite (every filter, combined, owner email, the four sorts both ways, pages, bad values,
  operator only).
- You need an operator account (`operator:create`, as for the 0.6.1 checklist). The demo has Acme and Globex; create
  two or three organisations with **Create organisation** first (one owner left invited) so the filters have something
  to tell apart, and set one of them a plan with **Actions** (⋯) > **Plan...** (**Invoiced by us**, a contract end a
  month ago: it shows **Lapsed**).

| Date | Tester | Browser |
| ---- | ------ | ------- |
|      |        |         |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| F1  | Operator console (http://localhost:3001/operator), sign in | Above the table: the search ("Name, slug or owner email"), **Status**, **Plan**, **Payment**, **Owner**, **Set-up**, **Support access**, **Created from**, **Created to**; "N organisations" under them | |
| F2  | Type part of an owner's email (e.g. `alice@`) in the search | Only that organisation; the address ends in `?q=alice%40` | |
| F3  | Clear the search. **Status** > **Suspended** (suspend one first if none is) | Only suspended organisations; the address has `status=suspended`; **Clear filters** appears | |
| F4  | **Plan** > **Lapsed (contract ended)** on top | Only the organisation with the ended contract (if it is also suspended; otherwise "0 organisations" and "No organisations match") | |
| F5  | Press the browser's **Back** | The list and the **Plan** filter are as before F4 | |
| F6  | **Clear filters** | The whole list again; the address is `/operator` | |
| F7  | **Owner** > **Invitation pending** | Only organisations whose owner has not accepted (the ones you created) | |
| F8  | **Owner** > **Any**; **Created from** today | Only the organisations created today | |
| F9  | **Clear filters**; click the **Users** column header twice | Most users first; the header shows the arrow down; the address has `sort=-users` | |
| F10 | Copy the address, open it in a new tab | The same filters and order | |
| F11 | Optional: as Acme's Administrator grant support access (Settings > Support access), then in the console **Support access** > **Granted** | Only Acme, with "Support access granted until ..." | |

## Time zones (0.6.9)

The organisation's time zone, its day and the hour of its mails, and a person's own zone for showing times (ED-84;
guides [12](../guides/12-set-up-your-organisation.md) and [7](../guides/07-people-and-logins.md)). About 15 minutes.

- Written for **version 0.6.9** (unreleased). Before release (AUDIT B.91) the whole API suite ran directly, through
  PgBouncer and on a host in another time zone, with the time zone suite (the setting, `/v1/auth/me`, a new
  organisation's zone, overdue at the India day boundary, report buckets, the daily jobs once per local day from 08:00,
  a mail in the person's own zone).
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0740 runs by itself; every
  organisation starts on Asia/Kolkata).

| Date | Tester | Browser / phone |
| ---- | ------ | --------------- |
|      |        |                 |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| F1  | Sign in as `owner@acme.example`, **Settings > Organisation** | **Time zone** shows "(UTC+05:30) Asia/Kolkata" | |
| F2  | Type `new york` in **Time zone**, pick "(UTC-05:00) America/New_York", **Save** | Saved; **Settings > Audit log** has the change of the organisation with the old and the new zone | |
| F3  | **Loaners**: a loan due today (in India) seen before and after F2 | While the zone is India, a loan due on India's date is **Due today**; in New York's zone (still the previous day there in the Indian morning) it is **On loan**, or **Overdue** once New York's date is past the due date. Put the zone back to Asia/Kolkata | |
| F4  | Late in the evening (after 23:00 India time) note a loan due today; look again after midnight India time | **Due today** before midnight, **Overdue** after it (no longer at 05:30) | |
| F5  | **Reports** | Under the period: "Days are counted in Asia/Kolkata" (the organisation's zone) | |
| F6  | User menu > **Preferences** > **Time zone**: choose "(UTC+00:00) Europe/London" | Times on an asset's **History** and on the loan desk move back by 5:30 hours; due dates stay the same | |
| F7  | Choose **Same as the organisation (Asia/Kolkata)** again | The times are back as before | |
| F8  | Phone: **Me** > **Time zone**, choose a zone, then open an asset's card | Its times are shown in the chosen zone; **Same as the organisation** puts it back | |
| F9  | In a browser whose computer is set to another time zone (e.g. Europe/Berlin), sign up and create an organisation (or **Create an organisation** in the user menu) | The new organisation's **Settings > Organisation** shows that zone | |
| F10 | Operator console > **Create organisation** | The new organisation has the operator browser's zone | |
| F11 | The next morning, look at the time of the reminder mails (Mailpit http://localhost:8025, loans overdue or the daily summary) | They arrive at about 08:00 India time (between 08:00 and 09:00), once that day | |
| F12 | As Administrator invite somebody (Settings > Users) and set their time zone to America/New_York | The invitation mail says when it expires in New York time, with "(America/New_York)" | |

### Founder decisions to take (ED-84)

ED-84 lists nine questions, each built as recommended: Asia/Kolkata for existing organisations; the creating browser's
zone for a new one; 08:00 local, fixed; days start at local midnight; a change applies at once; a person's zone only
changes how times are shown; the operator console keeps the operator's browser zone; billing dates stay as recorded;
CSV with the offset, XLSX in local time, the full data export in UTC. Tell us if any should be different.

## Phone notifications and the App Review demo organisation (0.8.5)

Notifications on the phone (M6-MOBL-03) and the organisation for the stores' reviewers (M6-MOBL-01; ED-95; user guide
[29](../guides/29-phone-notifications.md), [store-readiness.md section 6](../engineering/store-readiness.md)). About 30
minutes, after the Expo account exists (FOUNDER-TODO section 3).

- Written for **version 0.8.5** (unreleased). Before release (AUDIT B.123) the whole API suite ran directly and through
  PgBouncer, with the push suite against a fake of Expo's push service and the App Review suite. A real notification
  on a real phone was **not** tested: it needs a development or store build (Expo Go on Android cannot receive remote
  notifications since SDK 53) with the EAS project id.
- Bring the stack up to date: `git pull`, then `docker compose up -d --build` (migration 0910 runs by itself). Set
  `PUSH_ENABLED=true` on the api and the worker for N1-N8.

| Date | Tester | Phone (build) |
| ---- | ------ | ------------- |
|      |        |               |

| #   | Do this | Expected | OK / Not OK |
| --- | ------- | -------- | ----------- |
| N1  | Phone (development or store build), signed in: **Me** | **Notifications on this phone** is off, with a sentence on what it sends; no permission was asked at start | |
| N2  | Turn it on | The phone asks for permission once; allowed, the setting stays on | |
| N3  | Web, as another user: check out an asset to the phone's user | Within a minute the phone shows a notification with a generic title and "Open Asset Tracker to see it." (no asset or person name) | |
| N4  | Tap the notification | The app opens on that asset's card | |
| N5  | Web, the phone's user: user menu > **Notifications**; in the **Phone** column turn off "Asset assigned to you", repeat N3 | No notification on the phone; the bell in the web still shows it | |
| N6  | Phone: **Sign out**, repeat N3 for the same user | No notification on that phone | |
| N7  | Sign in again and turn the setting on; web **Security**: sign the phone out | No notification after the next N3 | |
| N8  | Turn the setting off in **Me** | No notification after the next N3 | |
| N9  | Server: `node dist/cli/main.js demo:review-tenant --sheet /tmp/review.pdf` | Prints the reviewer's email and a password once; the PDF has the steps and seven QR codes | |
| N10 | Sign in on the phone with the reviewer's login | No MFA step; Home shows the demo organisation's assets; scanning a label of the sheet opens its asset | |
| N11 | Web as the reviewer: **Settings > Billing**, invite a user, **Create an organisation** | Refused or not offered | |
| N12 | Run the command again with `--reset` | The same password works; the data is back to the demo data | |

### Founder decisions to take (ED-95)

Push defaults (on for what needs attention soon, off for reports and digests), Expo as the push service and the
reviewer's role (Asset manager) were built as recommended in ED-95. Tell us if any should be different.
