# Payments: providers, routing, renewals, invoices and GST

The payments engine of 0.7.0 (ED-85, plan decision 36). Payment providers **only receive payments** (and give them back
for a refund); plans, prices, subscriptions, renewals, dunning, the grace and the invoices are ours. Code:
`apps/api/src/billing/` (engine `engine.service.ts`, providers and routing `providers.service.ts`, adapters
`adapters/`, catalogue `catalogue.ts`, GST `gst.ts`, invoices `invoices.ts`), operator side
`apps/api/src/operator/operator-payments.*`. Razorpay specifics: [razorpay.md](razorpay.md); PayU: section 9.

## 1. Providers

| Kind | State | Credentials (secrets encrypted) |
| --- | --- | --- |
| `razorpay` | built (recurring payments) | key id (public), `key_secret`, `webhook_secret` |
| `payu` | built (standing instructions, hosted checkout; 0.7.1, section 9) | merchant key (public), `salt`; mode test or live chosen by the operator |
| `fake` | development and tests only (refused in production) | `webhook_secret` |
| `stripe`, `cashfree` | phase 2 (`adapters/phase2.ts`: TODOs, credential fields) | listed as "Coming soon" |

The operator adds a provider in **Payment providers** (DISABLED), tests the connection, enables it. Adding or changing
keys asks for the operator's authenticator code again. Secrets: EnvelopeSecretBox ciphertext in
`identity.payment_provider.secret_ciphertext` (context `payment-provider:<id>`), the last 4 characters in
`secret_hints`; never answered, never logged, never in the audit log. **Disable**: no new checkout; existing
subscriptions keep renewing on their mandates. **Remove**: only when no subscription (incomplete, active, pending
approval, past due, grace), mandate (pending, active, paused) or pending payment uses it (`409 provider-in-use` with the
counts); the secrets are erased, the row kept for history. Each provider has its webhook URL
`/v1/billing/webhooks/<id>`.

Environment: no provider keys. `PAYMENT_PROVIDER=none` switches online checkout off; outside production unset (or
`fake`) adds the built-in fake provider when no console provider routes. `cli billing:provider-import-env` (development)
copies `RAZORPAY_*` into a console provider.

## 2. Routing

`identity.payment_route`: an ordered list of `(provider, currency | any, country | any)`. A new checkout goes through
the **first enabled** provider whose currency and country match; with no rule at all, the oldest enabled provider. The
country is the organisation's billing details' (else `BILLING_DEFAULT_COUNTRY`, IN); the currency follows from it (INR
for India and while no other currency has prices). The customer never chooses. A subscription is always charged by the
provider that took its first payment.

## 3. Prices

`catalogue.ts` (plan decision 34, before GST): Starter INR 3,499 a month / 34,990 a year; Pro INR 10,999 / 1,09,990.
Minor units (paise). A subscription records the price it was bought at; a renewal is charged at the catalogue's price of
the renewal day. A currency without prices cannot be bought.

## 4. Subscriptions and their states

`identity.plan_subscription` (reference `sub_<32 hex>`; the plan row's `provider_ref`):

| Status | Meaning |
| --- | --- |
| `incomplete` | checkout started, first payment not verified |
| `active` | paid through `current_period_end` |
| `pending_approval` | the next renewal needs the customer (above INR 15,000, or no active mandate) |
| `past_due` | a renewal charge failed before the period end; tried again |
| `grace` | the period ended unpaid; works until `grace_ends_at` (`BILLING_PAYMENT_GRACE_DAYS`, 7) |
| `cancelled` | cancelled at the period end |
| `lapsed` | the grace ran out (the plan row's own rule already applies the Free limits) |
| `replaced` | Change plan: a newer subscription took over (no proration) |
| `abandoned` | a checkout that failed at the provider, or a swept unfinished sign-up |

The plan row stays the entitlement source (ED-77): the first payment writes it; the end of an unpaid or cancelled period
sets its `contract_end` and `grace_days`; a late payment clears them.

## 5. Renewals and the RBI e-mandate rules

The hourly job `billing.renewals` (`BillingEngine.runRenewals(now)`):

1. **Due renewals**: subscriptions whose `next_charge_at` passed are claimed (the column cleared in the selecting
   statement: two schedulers never charge twice) and get the payment of the next period (unique per subscription and
   period while open or paid).
   - Within the automatic-debit limit and with an active mandate: **charge the mandate**, requested
     `BILLING_DEBIT_LEAD_HOURS` (48) before the renewal date. The provider sends the pre-debit notification (RBI: at
     least 24 hours before the debit) and debits after it; we also mail "Your plan renews on ...".
   - **Above INR 15,000** (`BILLING_AFA_LIMIT_MINOR`; RBI requires the customer's additional authentication of each such
     debit) or without an active mandate: **no automatic debit**. `BILLING_APPROVAL_LEAD_DAYS` (7) before the renewal
     date: `pending_approval`, a mail "Approve your renewal"; the customer pays in Settings > Plan and billing
     (`POST /v1/plan/subscription/approve-renewal`, a new checkout that also renews the mandate).
2. **Pending debits** are polled an hour after the request and hourly (a missed webhook is not lost).
3. **Periods that ended** unpaid: `grace` (plan row contract end + grace, the Administrators' `plan.payment_failed`, a
   mail); cancelled ones: `cancelled` (the mandate cancelled at the provider).
4. **Graces that ended**: `lapsed` (mail).

A failed charge: `past_due`, the next attempt after `BILLING_RETRY_HOURS` (48, then 72) while before the grace end; the
payer is mailed and can "Pay now". Invoices whose PDF or mail failed are retried by the same job.

## 6. Invoices, credit notes and GST

- One **GST tax invoice per paid payment**, issued in the same transaction as the payment. Numbers per kind and
  financial year (April to March, India time) from `identity.invoice_series`: the series row is updated in that
  transaction and stays locked until it commits, so the series has **no gap and no duplicate** under concurrency (a
  rolled-back payment gives its number back). Format `AT/2627/00001`, credit notes `CN/2627/00001` (16 characters at
  most; prefixes `BILLING_INVOICE_PREFIX`, `BILLING_CREDIT_NOTE_PREFIX`).
- **Supplier**: `BILLING_SUPPLIER_LEGAL_NAME`, `_ADDRESS`, `_GSTIN`, `_STATE_CODE` (placeholders until set:
  FOUNDER-TODO). **Customer**: the billing details (Settings > Plan and billing > Billing details: legal name, address,
  GST state, optional GSTIN checked with its check character and state, invoice email, mobile number), else the name and
  email of the checkout. Both are copied onto the invoice as issued.
- **Place of supply** (IGST Act s.12(2)): the customer's state when on record, else the supplier's. Same state as the
  supplier: **CGST + SGST** (9 % + 9 %; the odd paisa on SGST); another state: **IGST** 18 %; outside India: an
  **export** without tax (LUT). SAC `BILLING_SAC_CODE` (998314), rate `BILLING_GST_RATE_BP` (1800). The amount charged
  is the price plus the tax of the place of supply at the checkout or renewal.
- The PDF (pdfkit) is stored under the reserved owner `00000000-0000-4000-8000-00000000b111` of the storage key
  scheme, mailed to the invoice email, listed in **Invoices** and downloadable (`GET /v1/plan/invoices/{id}/pdf`,
  rendered again from the issued details when the file is missing).
- **Credit notes** for refunds (today: the sweep of paid but unfinished sign-ups). Invoices and credit notes are kept
  for the statutory period: they are not deleted with the organisation.

## 7. Webhooks

`POST /v1/billing/webhooks/{providerId}`: the provider's signature over the raw body first; the event id recorded once
per provider (`identity.payment_event`, no payload); the payment found by the provider's ids in our table and its state
**fetched** from the provider; `502` and nothing recorded when the provider cannot be reached.

## 8. Tests

`apps/api/test/billing/payments.e2e.test.ts` (the fake provider: provider CRUD, codes, encryption, routing, removal,
GST split, numbering under concurrency, renewals with an injected clock, approval, dunning, grace, lapse, cancel,
change plan, refund and credit note, webhook de-duplication per provider, isolation) and
`apps/api/test/billing/razorpay.e2e.test.ts` (Razorpay against `test/support/fake-razorpay.ts`),
`apps/api/test/billing/payu.e2e.test.ts` (PayU against `test/support/fake-payu.ts`); unit tests `engine.test.ts`,
`razorpay/razorpay.test.ts`, `payu/payu.test.ts` (recorded fixtures). The engine's `runRenewals(now, { only })` scopes a
test's run to its own subscriptions (the e2e files share a database). Suites that add providers route only their own
test country (`BILLING_DEFAULT_COUNTRY`) and disable or remove them afterwards.

## 9. PayU India (0.7.1, ED-85 phase 2)

Code: `adapters/payu.ts` (the adapter), `payu/payu-api.ts` (PayU's server API), `payu/hashes.ts` (the SHA-512
hashes, pure), the browser's way back `POST /v1/billing/checkout-return/{checkoutId}`
(`razorpay-webhook.controller.ts`, `BillingEngine.checkoutReturn`), web `lib/plan/hosted-checkout.ts` and
`app/signup/payment-return/`. Sources: docs.payu.in (hosted checkout, recurring payments, pre-debit notification,
verify payment, refunds, webhooks), December 2026.

**Credentials.** The merchant key (public: it is posted with the checkout form) and the **salt** (secret, encrypted
like every provider secret). No client id or secret: the hosted checkout and the server API (`postservice`) take only
the key and the salt, and PayU's webhooks carry a hash made with the same salt (no separate webhook secret). The key
does not say test or live, so the operator chooses the **mode**: test = `https://test.payu.in` (checkout and API),
live = `https://secure.payu.in/_payment` and `https://info.payu.in/merchant/postservice.php?form=2`.

**First payment = the standing instruction's registration (hosted checkout).** `createCheckout` builds the form for
PayU's page: `key`, `txnid` (ours, 25 characters at most, new on every checkout), `amount` (rupees, 2 decimals),
`productinfo`, `firstname`, `email`, `phone`, `udf1` (our payment id), `udf2` (our subscription), `surl` = `furl` =
`<API_PUBLIC_URL or WEB_BASE_URL>/v1/billing/checkout-return/<payment id>`, and for the renewals `api_version=7`,
`si=1`, `si_details` (`billingAmount` = the renewal amount as the most one debit may take, `MONTHLY` or `YEARLY`,
interval 1, start today, end in 10 years, India dates), `enforce_paymethod` (`creditcard|debitcard|upi`, or the
console's card-only / UPI-only setting). The **hash is computed on the server**:
`sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||si_details|SALT)` (without
`si_details` for a plain payment); the salt never reaches the browser. The API answers `ProviderCheckout.form`
(`action`, `method`, `fields`); the page posts it, so the **browser leaves the app** for PayU's page (web CSP
`form-action 'self' https://*.payu.in`). PayU takes the first payment at once and registers the card standing
instruction or the UPI AutoPay mandate; its `mihpayid` is the mandate's `authpayuid` (our mandate's token; its
"customer id" holds the method, `card` or `upi`, which the renewal and the revoke need). Above the automatic-debit
limit (INR 15,000: yearly Pro) no standing instruction is asked: every such renewal is approved by the customer
anyway, and UPI AutoPay refuses those amounts.

**The way back.** PayU posts the browser to the checkout-return URL (a cross-site form POST: no session cookie). The
API checks the **reverse hash** `sha512([additional_charges|]SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|
productinfo|amount|txnid|key)` (constant time), our txnid and amount, then asks PayU **`verify_payment`** of our txnid
(success, our amount, the same `mihpayid`) before marking the payment paid (subscription, plan row, invoice, as a
Razorpay confirmation). It always answers `303` to the web: **Settings > Plan and billing** (`/settings/plan/`) for an
organisation, `/signup/payment-return/` for a paid creation, with `checkout` and `result` (`paid`, `pending`,
`failed`). The page then confirms through the API with its session (`POST /v1/plan/checkout/confirm` with
`checkout_id`: the payment is already paid; a "paid" in the address alone proves nothing, the API refuses it) or, for
a paid creation, sends the same call again with `checkout_id` (kept in the tab's `sessionStorage` before leaving).
`pending` (UPI, the bank has not confirmed): PayU's webhook completes it.

**Renewal (RBI pre-debit notification).** PayU does NOT send the pre-debit notification on its own: the merchant must
call **`pre_debit_SI`** ("unless the Pre-Debit notification API is implemented, the Recurring Payment Transaction API
will not work"), at least **48 hours** before the debit (cards; UPI monthly and yearly), at most 30 days; PayU then
notifies the customer (cards: an invoice; UPI: the UPI app). So `chargeMandate` (our scheduler, 48 hours ahead) sends
the pre-debit notification with the debit date and answers `pending` with the scheduled debit's reference
(`si.<authpayuid>.<paise>.<time>.<method>` in `provider_payment_id`). The polling of pending payments
(`fetchPayment`, hourly) makes the debit **`si_transaction`** once 48 hours have passed (a new unique txnid, which is
also the card's `invoiceDisplayNumber` of the notification; UPI never at NPCI's peak hours 10:00-13:00 and
17:00-21:30 India time), then reads `verify_payment`. Cards are usually captured at once; UPI resolves in minutes
(webhook or the next poll). A txnid is never debited twice (PayU refuses a duplicate; the poll first asks
`verify_payment`). **With PayU set `BILLING_DEBIT_LEAD_HOURS` to 72** (FOUNDER-TODO): with the default 48 the debit
falls on the renewal date itself and an hourly run may start the grace before a UPI debit settles (a late payment
clears it). Above INR 15,000: never debited automatically (`autoDebitLimit`), "Approve your renewal" as for Razorpay.

**Webhooks** (`POST /v1/billing/webhooks/<provider id>`): set it on the PayU dashboard (**Developer > Webhooks**, for
successful and failed payments). PayU posts the payment's form fields with the **same reverse hash** as the browser's
return (no signature header); the state is then fetched with `verify_payment`. Event id: `payu:<mihpayid>:<status>`.
Mandate notifications (JSON, set up by PayU support): cards `sha512(status|authpayuId|notificationType|billingAmount|
paymentStartDate|paymentEndDate|message|eventDate|key|udf1..udf5|SALT)`, UPI `sha512(status|action|authpayuid|
dateTime|amount|endDate|SALT)`; a cancellation or revoke marks the mandate cancelled. Refund notifications carry no
hash: only noted.

**Refund** `cancel_refund_transaction` (`mihpayid`, our token, the amount); **cancel** `mandate_revoke` (cards) or
`upi_mandate_revoke` (UPI), with `{authPayuId, requestId}`; an already inactive mandate counts as stopped.
**Connection test**: `verify_payment` of a txnid nobody used (a wrong key or salt answers "Invalid Hash.").

**Founder set-up.** (1) A PayU business account with **recurring payments / standing instructions (cards and UPI
AutoPay)** switched on by PayU. (2) Dashboard > Test mode > Developer > API keys: the test merchant key and salt; later
the live ones (Merchant Salt version 1, the 32-character salt). (3) Console > Payment providers > Add provider >
PayU, mode **Test**, the key and the salt, the authenticator code; set the webhook URL it shows on the PayU dashboard
(Developer > Webhooks, payment success and failure); ask PayU support to send the card and UPI mandate notifications
to the same URL. (4) Test connection, a routing rule, Enable. (5) Pay once on the test page (test card
5123456789012346, 05/30, CVV 123, OTP 123456; or `test@upi`). Live: add a second provider with mode **Live** and the
live keys, then route to it.

**Live check.** `PAYU_LIVE_TEST=1 PAYU_ENV_FILE=/path/outside/the/repo/payu-test.env node apps/api/scripts/payu-live-test.mjs`
(after `pnpm build`; the file holds `PAYU_MERCHANT_KEY` and `PAYU_SALT` of a test account; skips without them; test
host only; prints no secret). It posts a real SI checkout form to test.payu.in (PayU must accept the hash) and checks
a flipped hash is refused, the reverse hash both ways, and PayU's answers to a pre-debit notification, a refund and a
revoke for unknown ids (refused by PayU, not by the hash). Run on 2026-12-14 against PayU's public test merchant:
9 of 9. Not covered without a real test account and a payment by hand: the answer PayU posts back after a real
payment (whether `si_details` changes the reverse hash: the docs say not), a real mandate, a debit, a webhook.
