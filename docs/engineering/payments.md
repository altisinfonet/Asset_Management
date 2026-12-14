# Payments: providers, routing, renewals, invoices and GST

The payments engine of 0.7.0 (ED-85, plan decision 36). Payment providers **only receive payments** (and give them back
for a refund); plans, prices, subscriptions, renewals, dunning, the grace and the invoices are ours. Code:
`apps/api/src/billing/` (engine `engine.service.ts`, providers and routing `providers.service.ts`, adapters
`adapters/`, catalogue `catalogue.ts`, GST `gst.ts`, invoices `invoices.ts`), operator side
`apps/api/src/operator/operator-payments.*`. Razorpay specifics: [razorpay.md](razorpay.md).

## 1. Providers

| Kind | State | Credentials (secrets encrypted) |
| --- | --- | --- |
| `razorpay` | built (recurring payments) | key id (public), `key_secret`, `webhook_secret` |
| `fake` | development and tests only (refused in production) | `webhook_secret` |
| `stripe`, `cashfree`, `payu` | phase 2 (`adapters/phase2.ts`: TODOs, credential fields) | listed as "Coming soon" |

The operator adds a provider in **Payment providers** (DISABLED), tests the connection, enables it. Adding or changing
keys asks for the operator's authenticator code again. Secrets: EnvelopeSecretBox ciphertext in
`identity.payment_provider.secret_ciphertext` (context `payment-provider:<id>`), the last 4 characters in
`secret_hints`; never answered, never logged, never in the audit log. **Disable**: no new checkout; existing
subscriptions keep renewing on their mandates. **Remove**: only when no subscription (incomplete, active, pending
approval, past due, grace), mandate (pending, active, paused) or pending payment uses it (`409 provider-in-use` with the
counts); the secrets are erased, the row kept for history. Each provider has its webhook URL
`/v1/billing/webhooks/<id>`.

**Card or UPI AutoPay (0.7.1).** A provider's recurring order may carry one payment method only (Razorpay: an order
without `method` offers cards only), so the customer chooses in OUR page before the checkout exists. The adapter says
which methods it takes (`mandateMethods()`: Razorpay both, or the one of its "First payment by" setting; the fake
both; an adapter without it: none, its own checkout decides) and receives the choice as `CheckoutRequest.method`. The
API answers them as `payment_methods` (`GET /v1/plan` for a new checkout through the routed provider,
`subscription.payment_methods` for "Approve your renewal" through the subscription's provider, the sign-up step) and
takes `method` on `POST /v1/plan/checkout`, `POST /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout`
and `POST /v1/auth/new-organisation`. The engine checks it before recording anything (`checkMandateMethod`): another
method than the provider takes is `422` at `/method` (`method-unavailable`); `card` without the payer's mobile number
(the request's `phone`, else the billing details') is `422` at `/phone` (`phone-required`). No method: the adapter's
default, as in 0.7.0.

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
`apps/api/test/billing/razorpay.e2e.test.ts` (Razorpay against `test/support/fake-razorpay.ts`); unit tests
`engine.test.ts`, `razorpay/razorpay.test.ts` (recorded fixtures). The engine's `runRenewals(now, { only })` scopes a
test's run to its own subscriptions (the e2e files share a database). Suites that add providers route only their own
test country (`BILLING_DEFAULT_COUNTRY`) and disable or remove them afterwards.
