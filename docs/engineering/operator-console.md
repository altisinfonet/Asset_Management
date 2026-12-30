# Operator console runbook

The operator console (M4-TOPS-01, decision ED-58) is where **we**, the people who run the Cloud service, manage the
organisations of the Cloud beta: create an organisation and invite its first owner, resend that invitation, suspend and
reactivate, and read what every operator did. It is not a tenant login and it cannot read any organisation's data
(assets, people, files, audit): it runs as its own database role, `app_operator`, which is granted only the operator
tables and the list of organisations. The one way to look into an organisation is a **support session** that the
organisation's Administrator allowed (section 9, ED-82).

- Web: `/operator` (organisations, support sessions), `/operator/login`, `/operator/audit`. Locally: http://localhost:3001/operator.
- API: `/v1/operator/*` (tag Operator in [API.md](../API.md)).
- Sign-in: email, password **and** the 6-digit code of an authenticator app, every time. Sessions end after 15 minutes
  without activity and after 4 hours at most.
- Menu: the side panel on the left (since 0.8.8): Organisations, Sign-ups, Payment providers, Prices, Languages, Usage,
  Support requests, Audit log, Settings. The button at its foot collapses it to icons; on a phone the menu button opens it.

## 1. What the server needs

| Setting                            | Value                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Role `app_operator`                | Created by `docker/postgres/init/01-roles.sql` (run as the database superuser). Docker Compose re-runs it on every `up` (service `postgres-roles`). |
| Migration 0232                     | Creates the operator tables and the grants. It **refuses to run** while the role is missing.            |
| `OPERATOR_DATABASE_URL` (api)      | `postgres://app_operator:<password>@<pgbouncer>:6432/app`. Compose sets it. Without it the console is off (its routes answer 404). |
| PgBouncer `userlist.txt`           | An `app_operator` line (the repo's dev file has `"app_operator" "dev"`).                                 |
| `OPERATOR_SESSION_IDLE_MINUTES`    | Default 15.                                                                                             |
| `OPERATOR_SESSION_ABSOLUTE_HOURS`  | Default 4.                                                                                              |
| Master key (`MASTER_KEY_FILE`)     | The CLI must use the **same** key as the api: it encrypts the operator's authenticator secret.          |

Production (managed Postgres): run `01-roles.sql` once as the master user with real passwords
(`psql ... -v app_owner_password=... -v app_user_password=... -v app_operator_password=... -v app_identity_password=... -v app_retention_password=... -f docker/postgres/init/01-roles.sql`;
every role, its pool and its variable: [database-roles.md](database-roles.md)),
then migrate, add the role to PgBouncer, and set `OPERATOR_DATABASE_URL` on the api, the worker and the scheduler (both
Compose files do): the console runs on the api only, but every process reads the console's Settings with it (section 7c).

## 2. Create the first operator account (CLI only)

Operator accounts exist only through the CLI. There is no screen or API that creates one, and the console's own
database role cannot insert one. The CLI runs over the owner connection (`MIGRATOR_DATABASE_URL`).

On the local Docker stack, use the `migrate` service's image, which already has the owner URL and the master key:

```bash
docker compose run --rm --entrypoint node migrate dist/cli/main.js operator:create --email you@example.com --name "Your Name"
```

From a checkout instead (after `pnpm --filter @assettracker/api build`; the command runs in `apps/api`, so a relative
key path starts there):

```bash
MIGRATOR_DATABASE_URL=postgres://app_owner:dev@localhost:5433/app \
MASTER_KEY_FILE=../../docker/secrets/master_key.dev \
pnpm --filter @assettracker/api cli operator:create --email you@example.com --name "Your Name"
```

It prints, **once**:

```
operator:  you@example.com (0193…)
password:  pB3…  (32 characters)
TOTP key:  JBSW…
TOTP URI:  otpauth://totp/Asset%20Tracker%20operator:you%40example.com?secret=…
```

1. Put the password in your password manager.
2. In your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password...), add an account by entering
   the **TOTP key** by hand (or make a QR code of the URI). It shows a 6-digit code that changes every 30 seconds.
3. Clear the terminal. Nothing of this is stored in clear anywhere.

Other commands (same variables):

| Command                                   | What it does                                                                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `operator:list`                           | Who can sign in: email, name, status, last sign-in.                                           |
| `operator:reset --email you@example.com`  | Lost phone or leaked password: a new password **and** a new TOTP key, all sessions ended.      |
| `operator:disable --email you@example.com`| The operator can no longer sign in; all sessions ended. `operator:reset` makes it active again. |

## 3. Sign in

Open `/operator` (it sends you to `/operator/login`), enter the email, the password and the current 6-digit code.

- Any wrong value answers the same "The email or password is incorrect" (the console never says which one).
- A code is accepted once: if a sign-in fails right after a successful one, wait for the next code.
- After 5 failed attempts for one email from one address, sign-in is locked for that address only for 15 minutes; a
  stranger who knows your email cannot lock you out from your own address (security review 2026-12-16). After 5 wrong
  authenticator codes with the RIGHT password (from any address) the account is locked everywhere for 15 minutes;
  after 50 failures for one email from all addresses together, or 30 from one address over any email, too. Every
  attempt is counted before it is checked, so many attempts at once get no more tries.
- Every attempt, failed or not, is in the audit log.

## 4. Create an organisation and invite its owner

1. **Organisations** > **New organisation**.
2. Name (for example "Acme Schools"), the owner's email, optionally the owner's name, a slug (the short name used in
   the organisation's address; derived from the name when empty) and the currency (default since 0.8.0: the usual one
   of the organisation's country, which the console sends from the operator's browser; ED-86). The owner checks the
   country, the first day of the week and the financial year in the set-up guide's first step.
3. **Create**. The organisation is created by the same bootstrap as `cli tenant:create` (roles, status labels,
   categories, label templates, the first-run set-up guide that the owner meets on the first sign-in, guide
   [12](../guides/12-set-up-your-organisation.md)) and the owner gets the same invitation mail an administrator's invitation sends, with a link valid for
   7 days. Locally the mail is in Mailpit (http://localhost:8025).
4. The list shows the owner as **Invitation pending** until they accept. **Resend invitation** in the row's **Actions**
   menu (⋯) sends a new link (the old one stops working); it is offered only while the invitation is pending.

A slug that already exists is refused ("An organisation with the slug … already exists"): the console never reuses an
existing organisation.

## 4a. Find an organisation: search, filters and sort (0.6.7)

Above the **Organisations** table (founder 2026-12-11):

- **Search**: name, slug or the first owner's email, any case (`acme`, `ACME-sch`, `pepper@`).
- **Filters**, one value each, combined: **Status** (Active, Suspended); **Plan** (Free, Starter, Pro, Enterprise as
  set, a lapsed one included, or **Lapsed (contract ended)**: the contract ended and its grace passed); **Payment**
  (Card, Invoiced, Nothing to pay); **Owner** (Invitation pending, Joined: accepted, active or disabled since; an
  organisation without an owner is neither); **Set-up** (Not offered, In progress, Finished, Hidden); **Support
  access** (Granted: an active organisation whose Administrator's grant is in force; None); **Country** and **Paying
  country** (since 0.8.0, ED-86: searchable lists of every country by name; **Paying country** also has **Not
  entered**); **Created from** / **Created to** (days in UTC, both included).
- **Sort**: click **Organisation**, **Active assets**, **Users** or **Created** (ascending, descending, then back to
  the default, newest first).
- The number found ("12 organisations"), **Clear filters**, and pages of 50 (**Previous** / **Next**).
- Everything is in the address (`/operator?status=suspended&plan=lapsed&sort=-users`): bookmark it or send it to a
  colleague; **Back** returns to the previous filters (typing in the search does not add a step). An unknown value in
  an address is ignored. `/operator` alone is the whole list, newest first.

The server does it (`GET /v1/operator/organisations`: `q`, `status`, `plan`, `lapsed`, `payment`, `owner`,
`setup_guide`, `support`, `country`, `paying_country` (ISO codes, `none` for no billing details), `created_from`, `created_to`, `sort`, `cursor`, `limit`, `include_total`; a bad value is
`400` naming the parameter). It reads only what the console already reads: the directory, the overview (the counts,
the owner's email and status, the set-up guide), the plan row and the support grant lookup; never a tenant table. The
owner, set-up and counts are those of the last count (taken again when older than a minute for the rows shown, and
for organisations never counted before a search). No index was needed (one row per organisation).

## 5. Suspend and reactivate

Every action on an organisation is in its row's **Actions** menu (⋯, since 0.6.7): **Resend invitation** (while the
owner is invited), **Plan...**, **Audit log**, then **Suspend...** or **Reactivate...**, then **Cancel organisation...** / **Undo cancel...**
and **Legal hold...** (0.8.5); each "..." item asks first.

**Suspend** (with an optional reason) stops the organisation at once: its people cannot sign in, open sessions, phone
sign-ins and API keys are refused (`403 tenant-inactive`, "This workspace is not active. Contact your administrator."),
and its background jobs are skipped. Nothing is deleted. The web shows its people a full page "This workspace is not
active" with **Sign out** (the sign-in page says the same), the phone the same screen; **Sign out** still works and ends
the session for good. **Reactivate** lifts it; sessions and phones that have not expired or signed out meanwhile work
again.

### Cancel organisation, Undo cancel, Legal hold (0.8.5, ED-94)

Below Suspend / Reactivate the menu has **Cancel organisation...** (or **Undo cancel...** once cancelled) and **Legal
hold...** (or **Lift legal hold...**); none of them once the organisation is being deleted.

- **Cancel organisation...** asks for a reason (required) and the days until deletion (30 to 365; empty: 30,
  `ORGANISATION_CANCEL_RETENTION_DAYS`). The organisation is suspended at once (everything above applies), its data is
  kept, and its Administrators are mailed in their language with the deletion day and how to ask support for their data.
  The name cell says "Cancelled: deleted on <day>". Reactivate is not offered (and is `409`) while cancelled. Its card
  subscription is cancelled at the end of the period already paid, as the customer's own Cancel does it; nothing more
  is charged (ED-111). A suspended organisation is not charged either: its renewal waits until it is reactivated.
- Before the scheduler deletes a cancelled organisation it ends the card subscription at the provider (a Merchant of
  Record's too); the deletion waits while that fails. `tenant:purge` refuses an organisation whose card subscription is
  still live.
- The scheduler's daily `tenant.lifecycle` job mails the last notice 7 days before and deletes the organisation on the
  day (every row, file and sign-in), recording "Mailed the last notice before deletion" and "Deleted the data of an
  organisation" in this audit log and a tombstone without personal data.
- **Undo cancel...** (optional reason) calls the deletion off: the organisation goes back to active, or stays suspended
  if it was suspended before the cancellation. Its card subscription stays cancelled at the period end; an
  Administrator chooses a plan again in Plan and billing.
- **Legal hold...** (reason required) keeps everything of the organisation: no deletion (not by the scheduler, not by
  `tenant:purge`) and no storage clean-up while the "Legal hold" badge shows. **Lift legal hold...** ends it.

How to hand a cancelled organisation its data, and what to do when a purge fails:
[runbooks/organisation-lifecycle.md](runbooks/organisation-lifecycle.md).

## 6. What the counts mean

- **Active assets**: assets not archived, not disposed and not in a Retired status (the plans' count, ED-77; before
  0.6.1 only archived assets were left out). **Users**: login accounts not archived (invited, active or disabled).
- The counts are taken by the server inside each organisation and stored as numbers; they are refreshed when they are
  older than a minute (the list shows when they were counted). The console never reads the rows themselves.
- **Plan** (ED-77, 0.6.1): the plan as set (Free, Starter, Pro, Enterprise; an organisation without one is on Free: every
  organisation starts on Free, an operator sets another plan),
  how it is paid, the contract end, and **Lapsed** once a contract ended and its grace passed (the Free limits apply).

- **Country** (0.8.0, ED-86): the organisation's country (Settings > Organisation, copied with the counts; "Not
  counted yet" before its first count of 0.8.0), and under it who pays when that is another country ("Paid from United
  Kingdom", the country of its **Billing details**) or "Billing details not entered". The two can differ on purpose (a
  school paid for by its head office abroad); the paying country decides the currency and tax of the plan, the
  organisation's country only its defaults. The console's database role reads only the `country` column of the billing
  details (a column grant, migration 0815), nothing else of them.
- **Activation** (M4-TOPS-03, ED-60): the set-up guide's status (in progress, finished, hidden, not offered) and the
  dates the organisation reached its first asset, 100 active assets and its first label sheet. Recorded once inside the
  organisation and copied by the system with the counts: dates only. An organisation created before 0.4.0 shows "not
  offered" and records its dates from its next asset or label sheet on.

## 6a. Plan (M6-BILL-05, ED-77)

**Plan...** in an organisation's row **Actions** menu (⋯) sets its plan by hand, for an invoiced customer or to correct one: the plan, how it is
paid (**Card (self-service)**, **Invoiced by us**, **None**), an active-asset limit and a user limit (blank = the plan's
own), the SAML add-on (Pro only; Enterprise includes it), the contract start and end (inclusive), grace days after the
end (blank = `PLAN_GRACE_DAYS`, 14) and a note (invoice or PO number). The organisation sees the change within 30 seconds
(at once on the same api instance). Every save, and every refused one, is in the audit log
(`operator.organisation.plan_set`, with the settings before and after).

- The organisation's billing page then says "Your plan is managed by your account manager" (invoiced) with no card form.
- **Reminders:** the scheduler's daily job mails every active operator 30 and 7 days before a contract ends
  (`PLAN_REMINDER_DAYS`) and writes `operator.organisation.contract_reminder` (by `scheduler`); once the end and the grace
  have passed it mails again and writes `operator.organisation.plan_lapsed`. A new end date starts the reminders again.
  `docker compose run --rm --entrypoint node scheduler dist/cli/main.js plans:contract-check` runs the job now. The
  scheduler needs `OPERATOR_DATABASE_URL` for it (skipped and logged without).
- After the grace the **Free limits** apply (adding beyond them is refused; nothing is deleted or locked). Set a new
  contract end to restore the plan.
- **The subscription** (ED-85): when the organisation pays online, the dialog shows it read-only: **Paid through** the
  provider (its label and kind), the status (active, approval needed, payment failed, in grace, cancelled, lapsed), the
  next renewal, the saved payment method and the grace end.

### 6a-1. Payments and Refund... (0.7.2)

**Payments...** in an organisation's row **Actions** menu lists its paid payments (newest 20): amount, plan and period,
first payment or renewal, the provider that took it, the invoice number, and under each its refunds (status
**Refunded**, **Pending** at the provider, **Not confirmed**, **Failed**; amount, date, credit note, reason, who).

**Refund...** on a payment with something left:

1. Choose **All that is left** or **Part of it** (an amount in rupees, GST included, at most what is left).
2. Write the **Reason** (required: it goes into the audit log and onto the credit note).
3. Type your **authenticator code** (wrong codes count like failed sign-ins), then **Refund ₹...**.

The money goes back **through the provider that took the payment**. Once the provider accepts it, the customer's GST
**credit note** (CN/..., the GST in proportion for a part) is issued, emailed and listed in their invoices. A refund
never runs twice: a retry of the same dialog answers the first refund. **The plan is not changed**: it stays until its
period ends; to end it, use the customer's Cancel subscription or **Plan...**. If the provider **refuses**, nothing is
refunded (the row says **Failed**) and you can try again. If the provider **does not answer**, the row says **Not
confirmed** and the amount stays set aside: do not refund again; check the provider's dashboard; its refund webhook
settles it here. A refund the provider later reports failed keeps its credit note: refund by hand on the provider's
dashboard. Audited as `operator.billing.payment_refunded` (amount, reason, provider, credit note; `failed` for a wrong
code or a refusal).

**Refused payments and the location evidence** (since 0.8.3, AUDIT B.114; [payments.md](payments.md) section 6b).
**Payments...** also lists the payments refused for the customer's location, with a **Refused** badge: a payment not
in INR made with a card or UPI issued in India (or, with no card country reported, from a billing or IP country of
India). They were refunded in full automatically and have no invoice; there is nothing to refund. Under each payment
(paid or refused) a **Location** line shows the billing country, the IP country (the client address when the checkout
started), the card country the provider reported and the decision (India or abroad, and how it was decided); payments
made before 0.8.3 have none. Each refusal is also in the **Audit log** as `operator.billing.payment_refunded` with
`cause: location_mismatch`, the refusal (`card_issued_in_india` or `located_in_india`) and the evidence
(`billing_country`, `ip_country`, `card_country`, `card_international`, `location`, `basis`, `mismatch`). API:
`payments[]` of `GET /v1/operator/organisations/{id}/plan` (`status`: `paid` or `refused`; `location`).

## 6c. Payment providers (ED-85)

**Payment providers** (in the console's menu) is where the payment companies that take our customers' payments are set
up. Providers only receive payments: plans, prices, renewals and invoices are ours ([payments.md](payments.md)).

- **Add provider**: choose the type (Razorpay; Cashfree and PayU since 0.7.1; Stripe says "Coming soon"; Fake only
  on test stacks), a label, the key id and the secrets (Razorpay: key secret and webhook secret; Cashfree: **Account**
  Test or Live, the **App id** and the **Secret key**, which also signs its webhooks; PayU: the **Merchant key**, the
  **Salt** and **Mode** test or live, since a PayU key does not say), optionally restrict the first payment to card or
  UPI, its **Currencies accepted** (since 0.8.2, below), then your **authenticator code** again. It is saved **disabled**.
  Since 0.8.6 a type that already has accounts says so under its name ("Already added: Razorpay India (live) (Live,
  Enabled); ..."): adding it again creates a **second account** next to the first (test and live side by side, moving to
  a new account, two companies), so a second one is a deliberate choice. The page then shows the provider's **webhook
  URL**: set it on the provider's dashboard (Razorpay with the webhook secret, [razorpay.md](razorpay.md); Cashfree
  under Developers > Webhooks > Subscriptions, version 2025-01-01, [payments.md section 9](payments.md#9-cashfree-071);
  PayU under Developer > Webhooks, [payments.md section 10](payments.md#10-payu-india-071-ed-85-phase-2)). For PayU
  live, add a second provider in mode Live.
- The list shows each provider's mode (test or live), status, key id, the secrets as `•••• last4` (never more), the last
  connection test and what uses it (subscriptions, saved payment methods, pending payments). **Actions** (⋯): **Test
  connection**, **Enable** (only after a passing test), **Disable** (no new checkout; subscriptions already on it keep
  renewing), **Change keys** (the code again; the test must be repeated), **Name and settings...** (the label, the
  first-payment method and the Currencies accepted; no code), **Copy webhook URL**, **Remove**
  (refused while anything uses it, with the counts: disable it instead). **Changing the mode** (test or live, Cashfree
  and PayU) is a key change since 0.8.1 (AUDIT B.103): it asks for your authenticator code, resets the connection test
  and **disables** the provider until you test and enable it again; the operator audit log records the mode and status
  before and after (`provider_keys_changed`).
- **Currencies accepted** (since 0.8.2, AUDIT B.112): the currencies a new checkout may go through this provider in;
  **INR** unless you tick others (providers added before 0.8.2 too). The list under the provider's name says them.
  Cashfree and PayU take recurring payments in INR only (INR is fixed). Razorpay takes other currencies by card once
  **International payments** is activated on your Razorpay account (Account & Settings > International payments); UPI
  AutoPay is INR only, so a provider restricted to UPI is never offered outside INR. A customer whose currency no
  enabled provider accepts sees "There is no way to pay in USD online yet". Renewals of subscriptions already on a
  provider continue whatever its currencies. Changes are audited (`provider_updated`, the currencies before and after).
- **Automatic refunds** (since 0.8.1, AUDIT B.103) appear in an organisation's **Payments...** like yours, requested by
  `system`, and in the operator audit log (`payment_refunded` with `automatic: true` and the cause): a payment made
  after its checkout expired (24 hours, `BILLING_CHECKOUT_EXPIRY_HOURS`), a renewal debited after the customer cancelled,
  the GST part of a payment made with a card from outside India, a payment paid twice (`cause: paid_twice`, refunded
  straight through the provider), and since 0.8.3 a payment refused for the customer's location
  (`cause: location_mismatch`, section 6a-1). One the provider refused or could not take is logged for you: refund it on the
  provider's dashboard.
- **The availability list** (the routing rules; since 0.8.0, ED-88): an ordered list of rules (provider, currency,
  country; any = blank). A new checkout OFFERS the customer every enabled provider whose rule matches its currency and
  country, **in this order**, each once; the first is preselected (it is the provider the rules chose before 0.8.0, so
  nothing changes for customers until a second provider matches). The customer may pick another. With no rule, every
  enabled provider is offered, oldest first. Put the provider you prefer first. **Warnings** show under a rule as you
  edit, and never stop **Save rules**: "Adds nothing" (an earlier rule already offers this provider for the same or a
  broader currency and country), "Never used" (there are no prices in its currency), "Skipped" (its provider is
  disabled), and under
  the list when no rule with an enabled provider offers a priced currency (its checkouts would be refused) or offers it
  only for some countries (customers elsewhere could not pay). Since 0.8.2 also "Offers nothing" under a rule for a
  currency its provider does not accept, and under the list a priced currency that no enabled provider accepts (its
  payers have no way to pay online); the preview offers only the providers that accept the currency.
- Renewals and refunds always stay with the provider that holds the customer's saved payment method. A customer who
  pays **Approve your renewal** or **Pay now** through another offered provider moves the subscription there.
- Every change is in the audit log (`operator.billing.provider_added`, `_updated`, `_keys_changed`, `_tested`,
  `_enabled`, `_disabled`, `_removed`, `operator.billing.routing_updated`), with the last 4 characters of a secret at
  most. Wrong authenticator codes count like failed sign-ins.
- **Paddle** (since 0.8.4, ED-89; [payments.md section 11](payments.md#11-paddle-the-merchant-of-record-outside-india-084-ed-89)):
  the **Merchant of Record** for customers outside India. Paddle sells to the customer, renews and retries the
  subscription, adds and files the local VAT or sales tax and issues the invoice; nothing of it is charged by our
  renewals and no GST invoice of ours is issued for it. **Add provider > Paddle**: the **Client-side token** (public;
  `test_...` means the sandbox, `live_...` production: the environment follows from it), the **API key**, the
  **Notification secret** (the secret key of the notification destination you create on Paddle's dashboard with the
  webhook URL shown here) and the **Tax category** of its products (`saas` unless that category is not enabled on the
  Paddle account). **Test connection** also prepares Paddle's two products (Starter, Pro) once; the row then says the
  products are ready. **Currencies accepted**: USD, EUR and GBP when you tick nothing, any of Paddle's currencies,
  never INR. For a paying country outside India Paddle is offered **first** to the customer (when a rule offers it),
  in India never; a customer whose billing country, connection or last card says India is refused before paying.
  **Refund...** of a Paddle payment creates a Paddle **adjustment**: it shows `pending` until Paddle approves it
  (usually within minutes; the sandbox every ten minutes), then `processed` (or `failed` if Paddle rejected it), and
  Paddle issues the credit note (no CN/... of ours). The dashboard set-up step by step is in payments.md section 11.
- **Stripe** (since 0.8.7, ED-99; [payments.md section 12](payments.md#12-stripe-for-customers-outside-india-087-ed-99)):
  for customers **outside India** only. Stripe Billing renews and retries the subscription (nothing is charged by our
  renewals), but **we stay the seller**: every Stripe payment gets our invoice (an export of services) and every refund
  our credit note. **Add provider > Stripe**: the **Publishable key** (public; `pk_test_...` test mode, `pk_live_...`
  live: the mode follows from it), the **Secret key** (`sk_...`, or better a restricted key `rk_...` with the
  permissions the field's hint lists) and the **Signing secret** of the webhook endpoint you add in the Stripe
  Dashboard (Developers > Webhooks) with the webhook URL shown here. **Stripe Tax** (off by default): on, Stripe adds the
  customer's local VAT or sales tax where the Stripe account is registered for it, and our invoice shows it apart; turn
  it on only after the accountant has decided where the company registers (we file those taxes, not Stripe).
  **Test connection** reads the account (its country and default currency appear on the row) and prepares the two
  products (Starter, Pro) once. **Currencies accepted**: USD, EUR and GBP when you tick nothing, the other non-INR
  currencies of the Prices page, never INR. **Paddle or Stripe?** Offer **Paddle** where you do not want to handle the
  customer's tax (Paddle sells and files it); **Stripe** where we are happy to be the seller (our invoice, Stripe Tax
  optional); a rule may offer both for a country and currency, and the customer then chooses in **Pay with** (Paddle
  first). Stripe is never offered in India, whatever the rules say: a customer whose billing country, connection or
  last card says India is refused before paying, and a payment with a card issued in India is refunded. **Refund...**
  of a Stripe payment refunds the card through Stripe (`pending` until Stripe confirms, then `processed` or `failed`)
  and issues our credit note at once. Turn off Stripe's own invoice and receipt emails in its Dashboard (payments.md
  section 12): our invoice is the only one.

## 6d. Prices (0.8.0, ED-88)

**Prices** (in the console's menu, `/operator/prices`) is the price list: since plan decision 37 the plan prices are kept
here, not in the code, and a change needs no release ([payments.md section 3](payments.md#3-prices-080-ed-88)).

- **The list**: one row per currency with the price of Starter and Pro, monthly and yearly, **before tax** (GST is added
  in India; outside India the Merchant of Record adds its tax, step 4 of the international plan). It starts with the
  INR prices of plan decision 34. "Not sold" means that plan and period cannot be bought in that currency.
- **Add currency** (an ISO 4217 code such as USD, EUR or GBP) and **Edit**: type the amounts in the currency's units,
  then your **authenticator code** again (as for provider keys). Clearing every price of a currency removes it.
- **Price changes**: new checkouts pay the new price at once. A **decrease** reaches existing subscriptions at their next
  renewal. An **increase** reaches them only for renewals that start **30 days** later: their payers are e-mailed the
  notice when you save (the page says how many), and the row shows the price existing subscriptions keep until that
  date. Because a saved card or UPI AutoPay covers at most the amount it was set up for, those customers approve their
  first renewal after an increase once ("Approve your renewal"); automatic renewals resume after it.
- **Currency of a country**: by default India pays in INR, the euro countries in EUR, the United Kingdom in GBP and
  every other country in USD (the paying country is the customer's billing details' country). Under **Currency of each
  paying country**, **Add exception** sets another currency for a country, then **Save exceptions** (no code needed;
  audited). Since 0.8.6 the country is chosen from a searchable list in your language, written with its code
  ("Canada (CA)"); the code is what is stored. While a country's currency has no price at all, its
  customers pay in INR (as before 0.8.0).
- **Warnings** (never blocking Save): a currency that some plan or period has no price in ("Not available in your
  currency" for those customers), an exception or a default currency without any price (those customers pay in INR).
  A priced currency that no provider is offered for is warned about on **Payment providers** (its checkouts are
  refused), where a **preview** shows what a customer of a country and currency is offered, in order.
- **Check these prices** (0.8.6, AUDIT B.127; never blocking Save either), worked out by
  `apps/web/src/lib/operator/price-checks.ts`:
  - **Yearly against monthly**, per plan and currency: the yearly price is more than **12** monthly payments (paying
    yearly would cost more), or less than **8** (a discount of more than a third: probably a missing digit). Exactly
    12 or 8 is fine.
  - **The plan ladder**, per currency, monthly and yearly: Pro must cost more than Starter.
  - **Out of line with the other currencies**: each price is converted to US dollars with a small **fixed table of
    approximate exchange rates** in that file (`REFERENCE_RATES`, dated `REFERENCE_RATES_DATE`; there is no live rate
    source on purpose) and compared with the median of the other currencies' prices of the same plan and period; more
    than **2 times** higher or lower is warned about ("Starter, monthly: GBP is about 3 times higher than EUR"). With
    only two currencies it is said once, from the higher one. A currency without a rate in the table is not compared:
    add it (and update the date) when you start selling in it, and refresh the table about once a year.
- Audited: `operator.billing.prices_updated` (each change before and after, the notices; `failed` for a wrong code) and
  `operator.billing.currency_rules_updated` (the exceptions before and after).
- **The public website follows this page** (0.8.1): its pricing page and the home page's plans read the same list
  (`GET /v1/public/prices`, cached for 5 minutes), so a change here, a new currency or a currency exception shows on the
  website **within 5 minutes**, in the visitor's currency, with no website release. The website's own rupee prices
  (`PRICES_INR` in `apps/site/site.config.ts`) are only what it shows when the API cannot be reached.

## 6b. Sign-ups (ED-78)

**Sign-ups** (in the console's menu) shows the **funnel** card and the **Paid but unfinished sign-ups** (ED-81). The
funnel counts, for the last 30 days: sign-ups started, emails verified, organisations created, paid checkouts, and how
many of those organisations reached the first asset, 100 assets and the first labels.

**Location mismatches** (since 0.8.3, AUDIT B.114): "Location mismatches in the last 30 days: N, of which refused: M": the
payments of the last 30 days whose location evidence disagreed (the billing country against the card's country, or
the billing country against the IP country when the provider reported no card), and how many of them were refused and
refunded (a payment not in INR from a customer placed in India). Look at it monthly; the details are in each
organisation's **Payments...** (section 6a-1). API: `location_mismatches` (`total`, `refused`) of
`GET /v1/operator/funnel`.

**A second Free organisation for someone** (plan decision 30): a verified email may create one Free organisation; any
other needs a paid plan, for customers and in the console alike. There is no approval of a second Free organisation
(removed in 0.6.7, founder decision 2026-12-11; customers' requests were removed in 0.6.2). For a special case, for
example an IT contractor who looks after several schools, use **Organisations > Create organisation** (section 4):
name the organisation, give the person's email as the owner, then set its plan with **Plan** (section 6a). The person
gets the invitation by mail; if they already have a login with that email, they can also join it from **Create an
organisation** in the app's user menu, or from the sign-up step, where invitations are listed first. Organisations
created in the console are never counted by the one-Free rule.

## 7. Audit log

**Audit log** lists every operator action and sign-in attempt, newest first: when and who (the operator, the email
tried for a failed sign-in, or `scheduler`, the CLI user, `razorpay`), what was done **in plain words** ("Signed in",
"Suspended organisation", "Changed plan", "Started support session", "Support viewed assets", "Support was refused
(read-only)"), the organisation, succeeded or failed, and the IP address (from 1440 px). The log cannot be changed or
deleted by the console's role. Since 0.6.7 (founder 2026-12-11, ED-58 amendment):

- **Filters**, kept in the address (a reload or a copied link opens the same view): **Operator**, **Organisation**
  (the organisation row's **Actions** menu (⋯) > **Audit log** opens the log with it set), **Action** (grouped: Sign-in,
  Organisations, Plans and billing, Support, Data retention), **Outcome** and **From** / **To** (UTC days, both
  included). **Clear filters** resets them.
- **Support sessions in one line.** With **Group the requests of each support session** (on by default) the requests
  of one support session show as one line: "Support session by {operator} for {organisation}: 20 requests,
  12:41-12:43", with "1 refused" when some were refused. **Show the requests** opens them below it (50 at a time,
  **Show more requests**); untick the box to see every request as its own line. The grouping is done by the API over
  every matching request (`group=support_session`), so a session is never split across pages.
- **Details.** Select a line (or its **Details** button, or Enter on a focused line) for the drawer: time to the
  second, operator, organisation, outcome, IP address, request id, browser, the action's code, and what it recorded:
  a plan change as a **Changes** table (before / after), a reason, a support session's id, access level, reason and
  end, a support request's method, path and status (and why it was refused). Secrets are never shown ("Hidden"): the
  API redacts the detail like the organisation's audit log, and token-like parts of a path. **Show this support
  session** (on a support entry) filters the log to that session's start, requests and end.
- **Export CSV** downloads the filtered list (never grouped, at most 100,000 lines, newest first) with the time
  (UTC), operator, action code, outcome, organisation, IP address, browser, request id, the support request's session,
  method, path and status, and the rest of the detail as JSON; redacted like the screen.

API: `GET /v1/operator/audit-events` (filters `organisation_id`, `operator_id`, `action`, `outcome`, `from`, `to`,
`support_session_id`; `group=support_session`), `GET /v1/operator/audit-events/export` (CSV),
`GET /v1/operator/operators` (the operator filter). Every action is in the contract's enum
(`apps/api/src/operator/operator-actions.ts`); a new action is added there, to `gen.mjs` and to the web's
`lib/operator/audit-labels.ts` (unit tests on both sides fail otherwise).

## 7a. Support requests (0.6.8, ED-83)

**Support requests** (in the console's menu, between Sign-ups and Audit log) lists the **Contact support** messages
of every organisation, newest first: the reference (`SR-...`, also in the subject of the email to the support
address), when it was received, the organisation (its name opens Organisations searched for it), the person (name,
email and roles), the subject and the start of the message. **Read** (or a click on the line) opens the drawer: the
whole message as written, the app version and the browser or phone app, **Reply by email** (a mail to the person with
the reference in the subject) and **Only this organisation**. Filters: **Organisation**, **Subject**, **Received
from** / **to** (UTC days, both included), kept in the address; 25 a page, **Load more**.

The console still reads no tenant table: the page reads `identity.support_request_lookup` (migration 0700), a copy the
api writes with each message (the same details the support mailbox gets). The copy is deleted with the organisation,
and a person's copies when that person is erased. Reading the list is not written to the operator audit log (no list
of the console is). To look into the organisation's data about a message, start a support session from its row
(section 9) once an Administrator has granted access.

API: `GET /v1/operator/support-requests` (`organisation_id`, `category` as a comma list, `from`, `to`, `cursor`,
`limit`).

## 7b. Usage (M6-TOPS-03, ED-96; released in 0.8.5)

**Usage** (in the console's menu, before Support requests) shows which organisations use the service most or get the
most errors. Without an organisation it lists the **busiest organisations**: **Period** (last 24 hours or 7 days)
and **Rank by** (requests, server errors or slowest p95), with requests, server errors (5xx, with their share),
client errors (4xx), too many requests (429) and p95 per organisation; organisations without a request in the
period are left out. A name opens that organisation's usage.

An organisation's usage (also **Actions > Usage** on Organisations, or the Usage column's link): **Period** last 24
hours, 7 days (by hour), 30 days, 90 days or 13 months (by day; UTC hours and days); tiles with requests, server
errors and their rate, client errors, 429s, average and p95 time, import runs and exports (with failures); charts of
requests, errors (5xx and 4xx) and p95 (arrow keys read each point; **Show the numbers** shows them as a table); the
**slowest routes** (the 10 route patterns that took the most time; never a URL with ids); **background jobs** per
queue (completed, failed attempts, skipped); and the size now (active assets, users, stored files). Opening it is
written to the operator audit log (**Viewed usage of an organisation**).

On **Organisations**: the **Usage (24 h)** column (requests, 5xx and 429 when there are any; sortable, the busiest
first), and the **Usage (24 h)** filter: server errors, client errors, too many requests, active (a request in 24
hours), idle for 7 days.

How fresh: each server adds its counts every minute; the list's column, sort and filter come from a summary
recomputed every 5 minutes. Hours are kept 30 days, days 13 months. What is counted and the switches
(`USAGE_RECORDING`, `USAGE_FLUSH_SECONDS`, `USAGE_METRICS_TOP_N`): [monitoring.md](monitoring.md) section 3a.

API: `GET /v1/operator/organisations/{id}/usage?range=7d`; on `GET /v1/operator/organisations` the `usage` filter,
the `usage` summary of each item and the sorts `requests_24h`, `errors_24h`, `p95_24h`, `requests_7d`, `errors_7d`,
`p95_7d`.

## 7c. Settings (ED-101; released in 0.8.8)

**Settings** changes values of the whole service that otherwise come from the server's environment. A change works in the
api, the worker and the scheduler within about a minute, without a restart or a redeploy. A value that is not set here
keeps coming from the environment. Three tabs: **Email**, **Branding**, **General**; a fourth, **Storage**, is in section 7d
(released in 0.8.9).

Every change asks for the 6-digit code of your authenticator (wrong codes count like failed sign-ins), is refused when
somebody changed the same tab in the meantime (**Load again**), and is in the audit log by the **names** of the changed
fields. Passwords and client secrets are encrypted with the server's master key and never shown again: only "Stored, ends
in 1a2b". An empty secret field keeps the stored one.

**Not set here:** the product name, the phone app's icon, the website's and the documentation's support address, the
database passwords, the master key and the backup keys.

### Email

1. Enter the mail account: server, port, encryption (TLS, usually port 465, or STARTTLS, usually 587), user name,
   password, sender name and address. **Save account** keeps it as a draft; nothing changes for customers.
2. **Send a test email**: it goes to your own operator address. When it fails, the page says why in plain words (wrong
   password, unknown server, untrusted certificate, no answer).
3. **Switch on**, possible only when the test passed and nothing was changed since.

- **Use the server's settings** goes back to `SMTP_URL` and `MAIL_FROM`; the account stays saved as a draft.
- Editing the account in use makes a new draft; mail keeps going through the account in use until you switch the new one on.
- Mail that is waiting is sent through the account in force when it is sent.
- The password is asked again when the server or the user name changes: it is never sent to another server.
- The connection is always encrypted and the certificate checked. A server on a private or reserved network is refused,
  when you save it and again at every connection; a relay that really is on your network goes in
  `OUTBOUND_PRIVATE_ALLOWLIST`.
- The sender's domain needs its SPF, DKIM and DMARC records, as with the server's own settings.

### Branding

A **logo** and a **browser tab icon**: PNG, JPEG or WebP, at most 700 KB and 16 megapixels. The server decodes the file,
drops everything but the picture (camera data, hidden content) and stores a PNG (the logo inside 480 x 160, the icon
96 x 96). The page previews it on light and on dark.

- Customers see the logo on the sign-in pages, in the side panel, in e-mails (inside the message, not a link) and on
  invoices and credit notes issued from then on. An issued document keeps the logo it had.
- The logo takes the place of our mark; the name Axemtra always stays next to it (founder 2026-12-21).
  The console shows it in its side panel and on its sign-in page (founder 2026-12-21).
- The tab icon shows on every page of the web app and in the console (founder 2026-12-21).
- An upload of the tab icon also makes the icon for an **iPhone's home screen** (180 x 180, on white; AUDIT B.144). An
  icon uploaded before 0.8.9 must be uploaded once more. A phone keeps the icon it had when the app was added.
- **The website and the documentation site** show the logo and the tab icon too (founder 2026-12-21; ED-103, released in
  0.8.9), within about a minute and a half, at the next page load. Their servers ask the API once a minute
  (`BRANDING_API_URL`) and keep the last answer when it is away. If they still show our look: is the variable set, and
  what does the site's log say after `branding:`? A new site server shows our look until the api first answers.
- **Use the default** goes back. The phone app's logo and icon do not change.

### General

| Setting | What it does | When empty |
| --- | --- | --- |
| Support address | The address in the web app, the phone app and e-mails, and where Contact support messages go | `SUPPORT_EMAIL` |
| Public sign-up | On, Off or As set on the server. The page says what switching on does before you save | `SIGNUP_ENABLED` |
| Company details on invoices | Legal name, address, GSTIN, CIN and state, as a whole; the GSTIN's check character and state and the CIN's shape are checked | `BILLING_SUPPLIER_*` |
| Google, Microsoft | Client id, client secret (and Microsoft's tenant); the page shows the redirect address to register. The button appears once both are set, on the website and (from 0.8.11, ED-105) in the phone app, with the same registration | `GOOGLE_OIDC_*`, `MICROSOFT_OIDC_*` |

The client secret is asked again when the client id changes. The website and the documentation keep the support address
they were built with (`SUPPORT_EMAIL` in Coolify, then Redeploy).

### When the settings cannot be read

Each process reads them again every 20 seconds (`SERVICE_SETTINGS_REFRESH_SECONDS`) on the operator role's connection.

- **The database does not answer:** the values read last stay in force.
- **A secret does not decrypt** (another master key), or **a process has no `OPERATOR_DATABASE_URL`** while a tab is
  in use: that process logs an error (at most every 5 minutes) and **stops what depends on it instead of using the
  server's value**: mail is not sent (the job is retried 6 times, then it is in the dead-letter list), no invoice is
  issued, the Google or Microsoft button is not offered. A process that never read the General tab keeps sign-up closed.
  Only the support address and the logo fall back.
- **To repair:** enter the password or the client secret again here, or press **Use the server's settings**; mail
  still being retried then goes out ([mail-not-sent.md](runbooks/mail-not-sent.md) for what is past its retries).

API: `GET`/`PUT /v1/operator/settings/email`, `POST .../email/test`, `/switch-on`, `/use-server`;
`GET /v1/operator/settings/branding`, `PUT .../branding/{logo|favicon}`, `POST .../branding/{kind}/use-default`;
`GET`/`PUT /v1/operator/settings/general`. Public: `GET /v1/public/settings` (support address, logo and icon; cached
for a minute) and `GET /v1/public/images/{sha256}.png` (never changes, cached for a year). Code:
`apps/api/src/service-settings/` (what is in force), `src/operator/operator-settings.*` (the console's side),
`src/mail/console-smtp.ts`.

## 7d. Settings > Storage (ED-102; released in 0.8.9)

Which bucket the customers' files are in: **Cloudflare R2** or **Amazon S3**. The rules of section 7c apply (the
authenticator code, **Load again**, the audit log with field names only, the secret key encrypted and shown as "Stored,
ends in ..."). A change works in every process within about a minute, without a restart.

**The page copies nothing.** A developer copies the files first ([move-files.md](runbooks/move-files.md)). **Never delete
the old bucket: the database backups are in it.**

### Replace a key of the same bucket

No developer is needed: make a new key at the provider, enter it here, **Save account**, **Test the account**, **Switch
on**, then delete the old key at the provider.

### Another bucket or provider

1. Enter the account: provider, bucket, access key ID, secret key; for R2 the account ID and where the data is kept
   (Default or European Union), for S3 the region. There is no field for an address: the server builds it from these.
   **Save account** keeps it as a draft; nothing changes for customers.
2. **Test the account** shows three results:
   - **The server can use the bucket**: it lists, writes, reads and deletes a small file under `tenants/`, in a folder that
     belongs to no organisation.
   - **Your browser can upload and download files**: the only way to prove the bucket's CORS rule. When it fails, the page
     shows the rule to paste at the provider. The first test after saving may say **Getting ready** for up to two minutes:
     the page waits until the web server allows the new address, loads itself again and goes on by itself.
   - **Customers' files are in the new bucket**: the server takes up to 200 files, from as many organisations as it can,
     and looks for each in the new bucket with the same size. "12 of 200 checked files are missing in the new storage."
     It is a safety net; the proof is the developer's full comparison.
3. **Switch on** needs a passed test of exactly this draft, at most one hour old. The files are looked for once more; if
   one is missing, the switch is refused. There is no "switch anyway".

**Use the server's storage** goes back to the `S3_*` values in Coolify. If that is another bucket, the server is tested and
the files must be there too: files added since the switch have to be copied back first.

### When the account cannot be read

The database is down when a process starts, or the master key is another one: uploads, downloads and photos answer "try
again in a minute" (503), background jobs try again, and commands that touch files are refused. **The app never uses the
server's bucket instead**: files would be split over two places. Enter the same account again with its secret key, then
save, test and switch it on.

On a server that keeps files on its own disk (development) the tab is read-only.

**The browser's security policy.** The web server allows pages to load files only from known addresses. It asks the api for
them (`file_origins` of `GET /v1/public/settings`) at its start and every 20 seconds: the server's own, the one in use, and
the draft's from the moment it is saved. If the api does not answer, the last known ones stay. A page keeps the policy it
was opened with, so one that was open since before the draft was saved needs a reload after the switch.

API: `GET`/`PUT /v1/operator/settings/storage`, `POST .../storage/test`, `/test/browser`, `/switch-on`, `/use-server`. Code:
`apps/api/src/service-settings/storage-account.ts`, `src/platform/service-storage.ts` (the one storage every process and
command uses), `src/operator/operator-storage-settings.service.ts`, `src/operator/storage-check.ts`,
`apps/web/scripts/lib/files-origins.mjs`.

## 8. Troubleshooting

| Symptom                                                         | Cause and fix                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `migrate` fails: "role app_operator does not exist"             | Run `01-roles.sql` as the superuser (Compose: `docker compose up` runs `postgres-roles` first).    |
| Photos and uploads fail for everybody after a change of the storage | Settings > Storage shows what is in use and whether its key can be read (section 7d); [move-files.md](runbooks/move-files.md) section 10. |
| The console says it is not enabled (404)                        | `OPERATOR_DATABASE_URL` is not set on the api.                                                     |
| `password authentication failed for user "app_operator"` (pooled) | The PgBouncer `userlist.txt` lacks the role or has another password; restart PgBouncer after editing. |
| Sign-in says "Something went wrong on our side"; the api log has `SASL authentication failed` | PgBouncer was started before `app_operator` was added to `userlist.txt` and still has the old list. `docker compose up -d` runs `pgbouncer-reload`; or `docker compose restart pgbouncer`. |
| Mail stops, the worker's log says "set in the operator console but this process cannot read it" | The worker has no `OPERATOR_DATABASE_URL`, or its master key is not the one the password was encrypted with. Section 7c, "When the settings cannot be read". |
| The code is always refused                                      | The phone's clock is off, or the CLI used another master key than the api (run `operator:reset` with the right key). |
| `schema:lint` reports `app_operator has …`                      | A grant was widened by hand; remove it. The role may touch only the operator tables and the directory. |

## 9. Helping a customer: support sessions (M6-TOPS-04, ED-82)

You can look into a customer's web app only while the customer allows it. There is no other way in: no grant, no
session.

1. **The customer grants access.** Their Administrator opens **Settings > Support access** and grants it for 1 hour,
   24 hours or 7 days, **read-only** (the default) or **Allow changes**, with an optional note or ticket reference
   ([guide 24](../guides/24-let-support-look-in.md) is the page to send them). Never ask a customer for their password
   or their authenticator code, and never accept one.
2. **Check the console.** On **Organisations** the **Support access** column shows a short badge "Read-only" or
   "Changes allowed" with "until ..." under it; hover over it or Tab to it for the full end time and the customer's
   note. No grant ("None"): there is no way in; ask the customer to grant it.
3. **Start the session.** Open the row's **Actions** menu (⋯) and choose **Start support session...** (the first item,
   only while a grant is in force and the organisation is active), type the **reason** (the ticket, or one sentence; the
   customer reads it) and the current **6-digit code** of your authenticator app (asked again on purpose). The browser
   opens the customer's web app. The session lasts at most `SUPPORT_SESSION_MINUTES` (60) and never past the grant;
   start another one for longer work. The customer's Administrators get an email and a notification at once.
4. **What you see.** The customer's app as their Administrator sees it, with a permanent banner at the top: "Support
   session for <organisation> by <you> — read-only — ends at ...". Notifications, saved views, the Security page and
   switching organisation are hidden. Read-only: every change is refused with "This is a read-only support session:
   nothing was changed." With **Allow changes** you can change records; the records then name the Administrator who
   granted access as the person who changed them, and the audit log names you, marked support.
5. **What is always refused**, whatever the grant (`support-not-allowed`): passwords and two-factor, sessions, API
   keys, webhooks, Slack and Teams channels and connections, the notification rules, plan and billing, exports and the data export, the audit log screen, licence keys,
   users and roles, the organisation's settings and Settings > Support access itself. Ask the customer's Administrator
   to do those.
6. **End the session** with **End session** in the banner (you return to the console) or **End** in the console's
   **Support sessions** list. Signing out of the console ends your sessions too, and so does `operator:disable`.
   Leaving the console idle (its 15-minute idle timeout) does NOT end a support session: it lives until its own end (at
   most an hour, never past the grant). End it when you are done (security review 2026-12-16, documented).
7. **Everything is recorded.** Every page you open and every action you take is in the organisation's audit log as
   you, marked support (`support.request`, `support.session.*`), which the customer's Administrators see under Settings >
   Support access, and in our **Audit log** (`operator.support.*`). The customer sees your **name**; since 0.8.2 your own
   email is never shown to them (the support banner and `/v1/auth/me` give the team's support address instead), it stays
   in our audit log only.

| Symptom | Cause and fix |
| ------- | ------------- |
| "The support session ended" | The hour or the grant ran out, someone ended it, the customer revoked or replaced the grant, the Administrator who granted it lost the role, or you signed out of the console. If the grant is still in force, start a new session. |
| Start says support access is not granted (`support-access-not-granted`) | The grant expired or was revoked a moment ago. Ask the customer to grant it again. |
| Start says the code is wrong (`mfa-invalid-code`) | Wait for the next code (each code works once, also across the sign-in); after repeated failures wait 15 minutes. |
| Your own tenant login in this browser no longer works | The support cookie wins while a session lives. End the session first, or use another browser profile for your own tenant login. |

SSO for our staff is not available yet (no vendor chosen): the authenticator code at sign-in and at every session start
is the second factor until then.
