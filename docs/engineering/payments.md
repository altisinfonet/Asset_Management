# Payments: providers, the availability list, prices, renewals, invoices and GST

The payments engine of 0.7.0 (ED-85, plan decision 36), with the price list per currency and the customer's choice of
provider of 0.8.0 (ED-88, plan decision 37). Payment providers **only receive payments** (and give them back
for a refund); plans, prices, subscriptions, renewals, dunning, the grace and the invoices are ours. Code:
`apps/api/src/billing/` (engine `engine.service.ts`, providers and routing `providers.service.ts`, adapters
`adapters/`, prices `prices.ts` (the shapes in `catalogue.ts`), GST `gst.ts`, invoices `invoices.ts`), operator side
`apps/api/src/operator/operator-payments.*`. Razorpay specifics: [razorpay.md](razorpay.md); Cashfree (0.7.1):
[section 9](#9-cashfree-071); PayU (0.7.1): [section 10](#10-payu-india-071-ed-85-phase-2) below. **The exception since
0.8.4 (ED-89): Paddle**, a Merchant of Record for customers outside India, sells, renews, retries and invoices itself;
our subscription follows it ([section 11](#11-paddle-the-merchant-of-record-outside-india-084-ed-89)).

## 1. Providers

| Kind | State | Credentials (secrets encrypted) |
| --- | --- | --- |
| `razorpay` | built (recurring payments) | key id (public), `key_secret`, `webhook_secret` |
| `cashfree` | built in 0.7.1 (Subscriptions, ON_DEMAND plan; [section 9](#9-cashfree-071)) | app id (public), `secret_key` (also signs the webhooks); the mode chosen (test = sandbox) |
| `payu` | built in 0.7.1 (standing instructions, hosted checkout; [section 10](#10-payu-india-071-ed-85-phase-2)) | merchant key (public), `salt`; the mode chosen (test = test.payu.in) |
| `paddle` | built in 0.8.4, a **Merchant of Record** outside India ([section 11](#11-paddle-the-merchant-of-record-outside-india-084-ed-89)) | client-side token (public), `api_key`, `webhook_secret` (the notification secret); the mode from the token (`test_` sandbox, `live_` production) |
| `stripe` | built in 0.8.7 for customers **outside India** only, we are the seller ([section 12](#12-stripe-for-customers-outside-india-087-ed-99)) | publishable key (public; `pk_test_` / `pk_live_` sets the mode), `secret_key` (`sk_...` or a restricted `rk_...`), `webhook_secret` (the endpoint's signing secret, `whsec_...`) |
| `fake` | development and tests only (refused in production) | `webhook_secret` |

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
API answers them as `payment_methods` (`GET /v1/plan` for a new checkout through the first offered provider; since 0.8.0
each offered provider's own in `payment_providers[].methods`,
`subscription.payment_methods` for "Approve your renewal" through the subscription's provider, the sign-up step) and
takes `method` on `POST /v1/plan/checkout`, `POST /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout`
and `POST /v1/auth/new-organisation`. The engine checks it before recording anything (`checkMandateMethod`): another
method than the provider takes is `422` at `/method` (`method-unavailable`); `card` without the payer's mobile number
(the request's `phone`, else the billing details') is `422` at `/phone` (`phone-required`). No method: the adapter's
default, as in 0.7.0. Since 0.8.2 UPI AutoPay only for a payment in INR, a card otherwise ([section 2b](#2b-currencies-upi-autopay-only-in-inr-providers-by-currencies-accepted-082)).

Environment: no provider keys. `PAYMENT_PROVIDER=none` switches online checkout off; outside production unset (or
`fake`) adds the built-in fake provider when no console provider routes. `cli billing:provider-import-env` (development)
copies `RAZORPAY_*` into a console provider.

## 2. The availability list and the customer's choice (0.8.0, ED-88)

`identity.payment_route`: an ordered list of `(provider, currency | any, country | any)`. Since 0.8.0 it is the
**availability list** (the rows are unchanged; only their meaning): a new checkout in a currency and country OFFERS
every **enabled** provider whose rule matches, in the order of the rules, each once (`ProviderRegistry.eligible`); with
no rule at all, every enabled provider, oldest first; nothing in development and tests = the built-in fake. The
**first** offered is preselected: it is the provider 0.7.x's "first match" chose, so nothing changes for the customer
until a second provider matches. The country is the organisation's billing details' (else `BILLING_DEFAULT_COUNTRY`,
IN); the currency follows from it (section 3).

The API answers the offered providers as `payment_providers` (`GET /v1/plan`, the sign-up step and Create an
organisation; `subscription.payment_providers` for "Approve your renewal" and "Pay now"): `id`, `kind`, the provider's
**public name** (`PROVIDER_NAMES`: Razorpay, Cashfree Payments, PayU; never the operator's own label), `methods`
(`mandateMethods()`) and `phone_required`. `payment_methods` and `phone_required` at the top stay the first provider's
(0.7.x clients). The customer's choice is `provider_id` on `POST /v1/plan/checkout`,
`POST /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout` and `POST /v1/auth/new-organisation`; left out,
the first; one not offered for this checkout (unknown, disabled, not in the list for the currency and country) is
`422` at `/provider_id` (`provider-unavailable`) before anything is recorded (`chooseProvider`). The card or UPI choice
(`checkMandateMethod`) and the mobile number follow the chosen provider.

A subscription is always charged by the provider that holds its mandate. **Approve your renewal** and **Pay now** offer
the subscription's own provider first (enabled or not), then the others the list offers for its currency and the
paying country. Paying the renewal through another one moves the subscription there when it is paid (`markPaid`: its
`provider_id`, the new mandate); the old mandate is cancelled at ITS provider (`stopMandate` reads the mandate's own
provider). An approval started through another provider and left unpaid goes back to the subscription's provider at
the next run of the renewals. Refunds always go through the provider that took the payment.

**Warnings (0.7.2, updated in 0.8.0).** `GET /v1/operator/payment-routing` answers `priced_currencies` (the price list's,
section 3); the console checks the rules as they are edited (`apps/web/src/lib/operator/routing-warnings.ts`, pure,
unit-tested) and warns, never blocking Save, about: a rule that adds nothing (its provider is already offered by an
earlier rule with the same or a broader currency AND country), a rule naming a disabled provider (skipped), a rule for a
currency without prices, and, while rules exist, a priced currency that no enabled rule offers (its checkouts are
refused) or offers only for some countries.

## 2a. The payer's mobile number (0.7.2)

Each adapter says whether the first payment needs the payer's mobile number: `requiresPhone(method)` (Cashfree and
PayU always; Razorpay for a card, or always when the console restricts it to cards; an adapter without it: a card only).
`checkMandateMethod` refuses a checkout without one (`422 phone-required` at `/phone`) before anything is recorded;
the number is the request's `phone`, else the billing details', else the one given at the organisation's newest paid
checkout (`BillingEngine.payerPhone`; "Approve your renewal" and the renewals use the same). The sign-up step
(`CreateOrganisationStep`) and `GET /v1/plan` answer `phone_required` (true when the first offered provider needs it
whatever the method; since 0.8.0 each offered provider says it in `payment_providers[].phone_required`, and the page asks
for the number when the CHOSEN one needs it); the paid sign-up and Create an organisation then ask for it with the plan. The number of a paid sign-up is
kept on the subscription (`customer_phone`), not in a billing profile: Billing details need a legal name and an
address for the invoice that the sign-up does not ask; `GET /v1/plan/billing-details` shows the number until the
details are saved.

## 2b. Currencies: UPI AutoPay only in INR, providers by "Currencies accepted" (0.8.2)

**UPI AutoPay takes INR only** (`UPI_CURRENCY`, `methodsForCurrency`). For a payment in any other currency the engine
offers `card` alone: `mandateMethodsOf(adapter, currency)` answers `payment_methods` and
`payment_providers[].methods` without `upi` (nothing to choose), `checkMandateMethod(adapter, method, contact,
currency)` refuses `method: upi` with `422` at `/method` (`method-unavailable`, before anything is recorded) and uses
a card when no method is sent (`defaultMethodFor`), so a provider whose card e-mandate needs the payer's mobile number
answers `phone_required: true` outside INR. The same holds for "Approve your renewal" and "Pay now" (the
subscription's currency).

**Which currencies a provider takes.** Each adapter declares the currencies of its recurring payments
(`supportedCurrencies()`, the table `PROVIDER_CURRENCY_SUPPORT` in `adapters/adapter.ts`), from the providers'
documentation (read 2026-12-16):

| Kind | Recurring currencies | Source |
| --- | --- | --- |
| `razorpay` | any of its international currencies, cards only, once **International payments** is activated on the account; UPI AutoPay and e-mandates INR only | Razorpay Subscriptions FAQ, settings: "Enable this to accept recurring payments via cards for your subscriptions in any of our supported international currencies", UPI and eMandate: "Only INR is supported", "Only card payments support international currencies" ([razorpay.com/docs/build/llm-docs/payments/subscriptions/faqs.md](https://razorpay.com/docs/build/llm-docs/payments/subscriptions/faqs.md)); activation under Account & Settings, International payments ([razorpay.com/docs/payments/international-payments](https://razorpay.com/docs/payments/international-payments/)) |
| `cashfree` | INR | Subscriptions plans are created with `plan_currency` INR in every example and their limits are in rupees; international cards are accepted for standing instructions but the plan is in INR ([cashfree.com/docs/payments/subscription/payment-modes](https://www.cashfree.com/docs/payments/subscription/payment-modes.md), [create a plan](https://www.cashfree.com/docs/api-reference/payments/latest/subscription/plans/create)); no non-INR subscription currency is documented |
| `payu` | INR | "SI on International Cards", current scope: "Card Issuer is Non-Indian, Merchant is registered in India, and Transaction currency is INR" ([docs.payu.in/docs/international-cards-integration-recurring-payments](https://docs.payu.in/docs/international-cards-integration-recurring-payments)); the adapter refused other currencies already |
| `paddle` | its 33 supported currencies except INR (USD, EUR, GBP when not set); never offered in India | the `currency_code` enum of [create a transaction](https://developer.paddle.com/api-reference/transactions/create-transaction) and [supported currencies](https://developer.paddle.com/concepts/sell/supported-currencies); INR excluded by ED-89 (a customer in India pays our GST invoice). Also XBA, never a customer's currency: the paddle e2e suite's stand-in |
| `fake` | any | development and tests |
| `stripe` | any | phase 2, not built |

The operator chooses per provider which of them it is offered for: **Currencies accepted** (`settings.currencies` of
`identity.payment_provider`, no migration: the jsonb settings), **INR when not set** (so every provider added before
0.8.2 keeps its INR-only behaviour), only currencies of the kind's list (`422` at `/settings/currencies/{i}`,
`currency-unsupported`), audited before and after in `operator.billing.provider_added` / `provider_updated`. A
`PATCH` keeps the settings it does not name (Name and settings... sends the method and the currencies).
`acceptedCurrencies(kind, settings)` is what the registry reads; `ProviderRegistry.eligible(currency, country)` skips a
provider that does not accept the currency, or that has no first-payment method left in it (restricted to UPI
outside INR: `takesCurrency`). Nothing offered: as before, the built-in fake in development, else no checkout:
`GET /v1/plan` answers `no_payment_option: true` (online payment works, `engine.available()`, but nobody takes this
currency) and the checkout is `403 checkout-unavailable` ("There is no way to pay in USD online yet."). **Renewals are
not affected**: a subscription is charged by its own provider (`byId`), whatever its currencies now.

**The plan page's currency and tax sentence.** `GET /v1/plan` also answers `currency_reason` (`billing_country`,
`default_country`, `fallback`), `paying_country`, `wanted_currency` and `tax_note` (`gst` for INR, `before_tax`
otherwise). The page says which currency and why above the plans, then the tax sentence: INR "Prices are before GST;
18% GST is added." (plus, for a payer outside India, that a card issued abroad gets the GST back at once, section 6);
another currency "Prices are before tax." and that such a payment is taken from a card issued outside India without
GST (an Indian card or UPI pays in rupees: India in Billing details). Since 0.8.3 that is enforced: a payment in another
currency from a customer the evidence places in India is refused and refunded in full (section 6b).

**Warnings (0.8.2).** The availability list warns about a rule for a currency its provider does not accept ("Offers
nothing") and about a priced currency no enabled provider accepts ("customers who pay in USD have no way to pay
online"); the preview offers only the providers that accept the currency.

## 3. Prices (0.8.0, ED-88)

The operator keeps the **price list** in the console (**Prices**; `GET /v1/operator/prices`,
`PUT /v1/operator/prices/{currency}` with the authenticator code again): `identity.plan_price` (migration 0798), one row
per plan (Starter, Pro), billing period (monthly, yearly) and ISO 4217 currency, the amount in minor units **before
tax**. Seeded with plan decision 34's INR prices (Starter INR 3,499 a month / 34,990 a year; Pro INR 10,999 / 1,09,990),
so nothing changed for existing customers. `PriceList` (`prices.ts`) reads it on the sign-in pool each time (a change
applies at once, without a release). `catalogue.ts` keeps only the shapes and `addInterval`.

**The currency of a checkout** (`resolveCurrency`, pure): the paying country (billing details, else
`BILLING_DEFAULT_COUNTRY`) maps to the operator's exception (`identity.billing_currency_rule`,
`PUT /v1/operator/country-currencies`), else the default: India INR, the euro countries EUR (the 21 euro-area members,
Bulgaria since 2026-01-01, and Andorra, Monaco, San Marino, Vatican City), the United Kingdom GBP, everyone else USD.
While that currency has **no price at all**, the customer pays in **INR** (`FALLBACK_CURRENCY`, as in 0.7.x); once it
has some, a plan or period without a price in it is not available (`checkout-unavailable` before anything is recorded;
the plan page says "Not available in your currency"). `GET /v1/plan` answers the `currency` and the prices in it.

**The public price list** (0.8.1, `billing/public-prices.controller.ts`): `GET /v1/public/prices` (tag Billing, no
sign-in, no private data) answers every priced currency (INR first) with its four list prices in minor units before
tax and `tax` (`gst` for INR, `local` otherwise), and the `currency` a country pays in (`?country=DE`; left out:
`BILLING_DEFAULT_COUNTRY`), worked out by the checkout's own `resolveCurrency` over the same rows and exceptions, so
the INR fallback is the same. The public website reads it in the visitor's browser (the region of the browser
language is the country) and shows those prices in that currency, with a currency switcher; so the website shows what
a checkout charges. `Cache-Control: public, max-age=300` and a weak `ETag` (`If-None-Match`: `304`): a change in the
console reaches the website within 5 minutes. CORS: `Access-Control-Allow-Origin` only for the origins of `SITE_URL`
(the website, comma-separated; default the site's dev server `http://localhost:3005`; a simple GET, no preflight).
Limited per address: `BILLING_PUBLIC_MAX_PER_IP` in a throttle window, its own count (`public-prices:ip:`), `429`
with `Retry-After` (the CORS header is on the `429` too, so the website sees it and keeps its fallback).

**Price changes** (`priceChange`, `renewalAmount`, pure, the clock injected in the tests). New checkouts pay the list
price at once. Measured against what existing subscriptions pay today:

- a **decrease** (or the same) applies at each subscription's next renewal;
- an **increase** reaches existing subscriptions only for renewals whose period starts on or after `existing_from`
  (the change + `PRICE_NOTICE_DAYS`, 30): until then they pay `previous_amount`. The payers of every live subscription
  in that plan, period and currency (not cancelled at the period end) are mailed the notice once the change committed
  (`BillingEngine.noticePriceIncrease`, answered as `notices`). A subscription bought after the notice (`notice_at`)
  pays the new price. A second increase during a notice starts a new 30 days; bringing the price back down ends it.
  Since 0.8.14 (AUDIT B.159) each subscription's notice is a row of `identity.price_notice` (migration 1121):
  `BillingEngine.syncPriceNotices` writes the missing rows and mails the unsent ones page by page, from the price change
  and from every hourly renewals run (a failed mail again after an hour). The mail sets `effective_from`, 30 days after
  it (never before `existing_from`), the day it names; `PriceList.renewalPrice` (`noticedRenewalAmount`) charges at
  most the old price while the subscription's notice is missing, unsent, or `effective_from` is after the period
  start. A subscription without a payer e-mail is never told, so it keeps the old price.
- a price **removed** from the list: its subscriptions renew at the price they were bought at.

**The mandate's maximum.** A card e-mandate or UPI AutoPay is set up for at most the first payment's amount
(`maxAmount`). After an increase the renewal is above it, so the renewal waits for the customer's approval once
("Approve your renewal", a new mandate for the new amount); automatic debits resume after it. Found by the e2e test;
a higher maximum at the first checkout would avoid it (FOUNDER-TODO).

## 4. Subscriptions and their states

`identity.plan_subscription` (reference `sub_<32 hex>`; the plan row's `provider_ref`):

| Status | Meaning |
| --- | --- |
| `incomplete` | checkout started, first payment not verified |
| `active` | paid through `current_period_end` |
| `pending_approval` | the next renewal needs the customer (above INR 15,000, no active mandate, or since 0.8.3 a saved card issued in India on a subscription not in INR: section 6b) |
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
   period while open or paid). A renewal that throws (a database blip, the provider's settings not read) is due again
   an hour later; a claim lost by a stopped process (no `next_charge_at`, nothing of the next period beyond `created`,
   claimed over an hour ago) is due again at the next run (`rearmRenewals`, AUDIT B.159). The payment is stamped
   `requested_at` just before its debit is asked for: one found still `created` with that stamp (the process stopped
   right after asking) is never asked again, it becomes `pending` and is polled (logged for the operators).
   - Within the automatic-debit limit and with an active mandate: **charge the mandate**, requested
     `BILLING_DEBIT_LEAD_HOURS` (48) before the renewal date. The provider sends the pre-debit notification (RBI: at
     least 24 hours before the debit) and debits after it; we also mail "Your plan renews on ...". A provider that
     makes US send its pre-debit notification and debits only after its own notice (`preDebitNoticeHours()`: PayU,
     48 hours) is asked that much earlier (96 hours ahead), so its debit still lands 48 hours before the renewal
     date (`renewalSchedule`).
   - **Above INR 15,000** (`BILLING_AFA_LIMIT_MINOR`; RBI requires the customer's additional authentication of each such
     debit) or without an active mandate: **no automatic debit**. `BILLING_APPROVAL_LEAD_DAYS` (7) before the renewal
     date: `pending_approval`, a mail "Approve your renewal"; the customer pays in Settings > Plan and billing
     (`POST /v1/plan/subscription/approve-renewal`, a new checkout that also renews the mandate).
2. **Pending debits** are polled an hour after the request and hourly (a missed webhook is not lost).
3. **Periods that ended** unpaid: `grace` (plan row contract end + grace, the Administrators' `plan.payment_failed`, a
   mail); cancelled ones: `cancelled` (the mandate cancelled at the provider).
4. **Graces that ended**: `lapsed` (mail).
5. **Unpaid checkouts that expired** (0.8.1, AUDIT B.103): a first payment still `created` after
   `BILLING_CHECKOUT_EXPIRY_HOURS` (24) is `cancelled` with `checkout expired`, its subscription `abandoned`, and the
   provider's checkout stopped where it can be (`expireCheckout`: Cashfree's subscription is cancelled, so it can no
   longer be authorised; its `subscription_expiry_time` stays the mandate's lifetime, ten years, since it is not a
   checkout expiry; Razorpay orders and PayU txnids have nothing to stop). A payment of it that still arrives (webhook,
   hosted return, confirmation, also before the job ran) is recorded, refunded in full and activates nothing; the
   confirmation answers `payment-verification-failed`. A new checkout pays today's price.

**Cancel inside the debit window** (0.8.1, AUDIT B.103). Cancel subscription marks a renewal debit already asked for
(`pending`) in the same transaction, then asks its provider to stop it (`cancelCharge`): Cashfree cancels the charge
before its schedule date (`POST /subscriptions/{id}/payments/{payment_id}/manage`, `CANCEL`), PayU's is never made
(our `si_transaction` comes 48 hours after the pre-debit notification; `cancelled` while PayU knows no transaction of
the txnid), the fake stops it; the payment is then `cancelled`. Where it cannot be stopped (Razorpay's recurring payment
is created at once and debited after Razorpay's notice) the debit completes but never starts a new period: it is
recorded with its invoice and refunded in full with a credit note, through the same idempotent path as an operator's
refund (an owed refund, below; the operator audit `payment_refunded` with `automatic: true`). The plan
page says which (`subscription.renewal_debit`: `stopped`, `refund_when_debited`, `refunded`). Any renewal payment that
arrives for a payment already `cancelled` (the customer cancelled, the subscription was replaced or lapsed) is refunded
the same way.

**Attempts and earlier orders** (0.8.1, AUDIT B.103). A payment may get several orders: "Approve your renewal" through
another provider, the renewal job moving an unpaid approval back, the customer opening the checkout again, a new charge.
Every order replaced is kept in `billing_payment.earlier_orders` (`provider_id`, `provider_kind`, `order_id`, `at`).
A webhook naming an earlier order finds the payment through it, fetches the state from THAT provider and records the
payment as made there (the current order joins the list). The same payment paid a second time through another order is
refunded in full through the provider that took it (webhook `outcome: refunded`, operator audit `payment_refunded`
with `cause: paid_twice`); it is never lost and never a second period.

A failed charge: `past_due`, the next attempt after `BILLING_RETRY_HOURS` (48, then 72) while before the grace end; the
payer is mailed and can "Pay now". Invoices whose PDF or mail failed are retried by the same job
(`InvoiceService.catchUp`: a missing PDF until it is stored; since 0.8.14, AUDIT B.159, a failed mail for 7 days).

## 6. Invoices, credit notes and GST

- One **GST tax invoice per paid payment**, issued in the same transaction as the payment. Numbers per kind and
  financial year (April to March, India time) from `identity.invoice_series`: the series row is updated in that
  transaction and stays locked until it commits, so the series has **no gap and no duplicate** under concurrency (a
  rolled-back payment gives its number back). Format `AT/2627/00001`, credit notes `CN/2627/00001` (16 characters at
  most; prefixes `BILLING_INVOICE_PREFIX`, `BILLING_CREDIT_NOTE_PREFIX`).
- **Supplier**: `BILLING_SUPPLIER_LEGAL_NAME`, `_ADDRESS`, `_GSTIN`, `_CIN`, `_STATE_CODE` (placeholders until set:
  FOUNDER-TODO; the CIN prints no line while unset). **Customer**: the billing details (Settings > Plan and billing > Billing details: legal name, address,
  GST state, optional GSTIN checked with its check character and state, invoice email, mobile number), else the name and
  email of the checkout. Both are copied onto the invoice as issued. Since 0.8.0 (ED-86) the billing details work for a
  payer in any country (`region`, `tax_id_type`, `tax_id`; the address in the country's shape); the invoice reads only
  the members it always read, so India's GST invoice is unchanged and a payer outside India stays an export.
- **Place of supply** (IGST Act s.12(2)): the customer's state when on record, else the supplier's. Same state as the
  supplier: **CGST + SGST** (9 % + 9 %; the odd paisa on SGST); another state: **IGST** 18 %; outside India: an
  **export** without tax (LUT). SAC `BILLING_SAC_CODE` (998314), rate `BILLING_GST_RATE_BP` (1800). The amount charged
  is the price plus the tax of the place of supply at the checkout or renewal.
- **Who is an export: the payment, not the typed country** (founder decision 2026-12-15, AUDIT B.103;
  `supplyForPayment`, `gst.ts`). A payment is an export only when the provider reports the payer's card or account as
  issued outside India (`ProviderPayment.international`: Razorpay's `international`, Cashfree's
  `payment_method.card.card_country`, PayU's `cardCategory`; UPI and net banking are Indian; nothing reported: Indian)
  or when it is not in INR (India's providers take other currencies from foreign cards only). An Indian card or UPI
  always pays GST, whatever billing country was typed: CGST + SGST when the billing details' GST state is the
  supplier's, else IGST (a billing address outside India has no GST state: IGST, place of supply "India"); no billing
  details: the supplier's state, as before. The tax must be known before the charge and none of our providers reports
  the card's country before the payment, so a first payment (and an approval) in INR is charged as domestic; when the
  verified payment shows a foreign card, its invoice is issued as an export of the whole amount charged
  (`amount_taxable` = the total, no tax; `billing_payment.payer_international`) and the GST part is refunded at once
  with a credit note (net: the price without GST). The mandate keeps the card's country
  (`payment_mandate.international`): its renewals are charged and invoiced as exports without GST. Since 0.8.3 (ED-88
  amendment, AUDIT B.114) a non-INR payment is an export only when the evidence does not place the customer in India:
  one made with an Indian card or UPI (or, with no card country reported, from a billing or IP country of India) is
  refused and refunded in full instead of being invoiced as charged and logged (section 6b).
- The PDF (pdfkit) is stored under the reserved owner `00000000-0000-4000-8000-00000000b111` of the storage key
  scheme, mailed to the invoice email, listed in **Invoices** and downloadable (`GET /v1/plan/invoices/{id}/pdf`,
  rendered again from the issued details when the file is missing).
- **Credit notes** for refunds (the sweep of paid but unfinished sign-ups; an operator's Refund..., section 6a).
  Invoices and credit notes are not deleted with the organisation. Since 0.8.14 (ED-112, AUDIT B.163) neither are the
  subscriptions, payments, refunds and webhook event ids (the payer's personal data cleared, never charged again); the
  daily retention job deletes them all together, PDFs included, 8 whole financial years after the year of each
  payment's last record (`src/retention/billing-retention.ts`).

## 6a. Refunds by an operator (0.7.2)

`POST /v1/operator/organisations/{id}/payments/{paymentId}/refund` (the console's **Payments... > Refund...**;
`RefundService`, `billing/refunds.ts`, on the sign-in pool; `identity.billing_refund`, migration 0795):

1. The operator's authenticator code again (unless the `idempotency_key` already names a refund of this payment: then
   the first refund is answered as it is now, nothing is sent again, no second audit entry).
2. The payment is locked; the amount (absent: all that is left) must be at most `amount_total - refunded_amount`
   (`422` at `/amount`); not paid or refunded in full: `409`. The refund row (`requested`) is written and the
   amount **reserved** on the payment (`refunded_amount`), so two operators can never give back more than was paid.
3. `adapter.refund` through the provider that took the payment, with OUR reference `atr` + 20 hex (Cashfree's
   `refund_id` and idempotency key, PayU's token, Razorpay's notes).
4. Accepted (`pending` or `processed`): the GST credit note in the same transaction (`InvoiceService.creditNoteInTx`,
   series CN/..., CGST/SGST/IGST in proportion), then its PDF and the mail. Refused (4xx): `failed`, the amount
   released, `502 payment-provider-error`. Unreachable: stays `requested`, the amount kept, `502`; the provider's
   webhook settles it.
5. Webhooks: a signed refund event (Razorpay `refund.processed` / `refund.failed` / `refund.created`, Cashfree
   `SUBSCRIPTION_REFUND_STATUS`) names the refund by the provider's id or our reference and moves it (`pending` ->
   `processed`; `failed` releases the amount; a credit note already issued stays: refund by hand). PayU's refund
   notices carry no hash: only noted.
6. Audit: `operator.billing.payment_refunded` (amount, currency, reason, provider, credit note, full or part).

**A refund does not change the subscription** (decision, 0.7.2): the plan stays until its period ends; cancelling is a
separate action (the customer's Cancel subscription, or the operator's Plan...).

**Refunds the engine owes** (AUDIT B.159). A refund the engine makes itself (a payment that must not count: an expired
or abandoned checkout, a renewal debited after Cancel; the GST of an export; a payment refused for the customer's
location; a paid but unfinished sign-up) is written as a `billing_refund` row with status `owed` IN THE TRANSACTION that
records the money taken (`RefundService.owe`, the amount reserved, idempotent per key `auto-<cause>-<payment id>`).
After the commit the engine sends it (`executeOwed`: claimed `owed` -> `requested` once, then steps 3 and 4 above,
audited with `automatic: true` and the cause). When the process stopped in between, the hourly `billing.renewals` job
sends every `owed` refund older than 10 minutes (`runOwed`). The console shows an owed refund as `requested`. Before,
the refund was asked only after the commit, and a replayed webhook found the payment already paid: the money was
kept.

## 6b. The customer's location: evidence, not the typed country (0.8.3)

Founder decision 2026-12-16 (ED-88 amendment, AUDIT B.114; `billing/location.ts`, migration 0860). The billing
country is typed by the customer, so it is not enough to decide where the customer is. Each payment records three
pieces of evidence:

- **the billing details' country**, when the checkout, the renewal or the approval is created
  (`billing_payment.billing_country`);
- **the country of the client IP address** when the checkout or the approval starts (the trusted-proxy client address,
  `TRUST_PROXY`, looked up offline, below; `ip_country`, null when unknown and for an automatic renewal). Recorded by
  `POST /v1/plan/checkout`, `POST /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout` and
  `POST /v1/auth/new-organisation`;
- **the card's country** as the provider reports it after the payment (`card_country`): Cashfree's
  `payment_method.card.card_country` (alpha-2, or India's alpha-3 `IND`, read as `IN`; `cardCountryOf`), Razorpay's
  `international` (`false`: `IN`), PayU's `cardCategory` (domestic: `IN`); UPI is always `IN`; the fake provider in
  the tests (`fakeProviderControl.international`, `cardCountry`). A named country wins over the `international` flag.

**The rule** (`decideLocation`, pure, applied in this order):

1. The card (or UPI) was issued in India: the customer is in India. In INR, GST as before (section 6). In another
   currency the payment is **refused** (`card_issued_in_india`): an Indian customer pays in rupees with GST.
2. The card was issued outside India: an export. In INR the GST charged is refunded with a credit note (as in 0.8.1,
   AUDIT B.103).
3. The provider did not report the card's country: in INR, India (as before, `inr_unreported`). In another currency the
   billing and IP countries decide: when either says India the customer is in India (conservative for GST) and the
   payment is **refused** (`located_in_india`); otherwise an export (`billing_and_ip`).

| Card (provider's report) | Currency | Billing / IP country | Location | `basis` | Outcome | `mismatch` |
| --- | --- | --- | --- | --- | --- | --- |
| Indian card or UPI | INR | any | india | `card_india` | GST (CGST + SGST or IGST) | when the billing country is outside India |
| Indian card or UPI | other | any | india | `card_india` | refused, refunded in full | always |
| Issued outside India | INR | any | abroad | `card_abroad` | export; the GST refunded with a credit note | when the billing country is India |
| Issued outside India | other | any | abroad | `card_abroad` | export, no GST | when the billing country is India |
| Not reported | INR | any | india | `inr_unreported` | GST, as before | when billing and IP are both known and disagree on India |
| Not reported | other | either is IN | india | `billing_or_ip_india` | refused, refunded in full | always |
| Not reported | other | neither is IN (or unknown) | abroad | `billing_and_ip` | export, no GST | no |

A **mismatch** (the evidence disagrees, or a payment is refused) is stored with the payment, logged as a warning with
the three countries and the decision, and counted on the operator console. A payment that is unwanted anyway (its
checkout expired, the subscription was cancelled or replaced) keeps its own refund (section 5) and is not refused for
its location.

**Why** (sources read 2026-12-16; described in our own words):

- **India.** A supply of services is an export only when, among other conditions, the recipient is located outside
  India and the payment is received in convertible foreign exchange (IGST Act 2017, section 2(6)). The CBIC's circulars
  161/17/2021-GST and 202/14/2023-GST clarify conditions of that section. A country typed into a form does not show
  where the recipient is; an Indian card does.
- **The EU's rule for digital services** (Council Implementing Regulation (EU) No 282/2011, articles 24b and 24f, as
  amended by Council Implementing Regulation (EU) No 1042/2013): the supplier decides where the customer is from two
  pieces of evidence that do not contradict each other, from a list that includes the billing address, the IP address
  of the device and the country of the bank or card. We follow the same idea: never the typed country alone.
- **Industry practice.** Stripe Tax, Paddle and Intuit collect location evidence (billing address, IP address, card
  country) for the same reason.

**The IP database.** DB-IP's **IP to Country Lite** (`https://db-ip.com/db/download/ip-to-country-lite`), a free CSV
published monthly under the Creative Commons Attribution 4.0 International licence. The attribution "IP Geolocation by
DB-IP" with a link to `https://db-ip.com` is required: it is in the README's third-party notices. Offline: no licence
key, no account, no request at run time. `IP_COUNTRY_DB` names the file (plain CSV or `.gz`); `IpCountryService`
(`billing/ip-country.ts`) loads it once when the API starts (about 711,000 ranges in about 2 seconds; IPv4 in typed
arrays, IPv6 in pairs of 64-bit arrays, about 25 MB) and logs the number of ranges, or an error when the file cannot be
read. Rows are `first,last,country` (IPv4 or IPv6, inclusive); `ZZ` and anything unlisted are unknown; IPv4-mapped IPv6
addresses are looked up as IPv4. Without the file every address is unknown and the card decides alone (as before
0.8.3). `node scripts/ops/ip-country-update.mjs [target]` (default `./data/dbip-country-lite.csv.gz`) downloads the
month's file (else the previous month's), checks it (at least 100,000 lines, every line `first,last,CC`) and only then
replaces the target (a temporary file and a rename); run it monthly and restart the API. An IP country is country-level
and a VPN can hide it; that is why it only matters when the provider reports no card country, and only to place a
customer in India.

**A refused payment** (decided in `markPaid` before any invoice):

- **First payment** (a checkout, a paid sign-up, Create an organisation): refunded in full through the provider that
  took it (an owed refund, section 6a, key `auto-location-<payment id>`; no invoice was issued, so no credit
  note), the payment `failed` with the reason (`LOCATION_REFUSED`), its subscription `abandoned`, nothing activated or
  created. The customer gets `409 payment-location-mismatch` (extension members `reason`: `card_issued_in_india` or
  `located_in_india`, and `currency`) on `POST /v1/plan/checkout` (the fake provider pays at once),
  `/v1/plan/checkout/confirm`, `/v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout` and
  `POST /v1/auth/new-organisation`. A refusal that arrives by webhook is shown afterwards: `GET /v1/plan` answers
  `location_refusal` (`reason`, `currency`, `at`; for Administrators) for 7 days after it, unless a plan was paid since.
  The plan page says "Your card was issued in India, so this plan is billed in India in rupees with GST. Set India as
  the billing country in Billing details and pay again." (for `located_in_india`: "Your billing details or your
  connection place you in India, so ...").
- **Audit:** `operator.billing.payment_refunded` (`automatic: true`, `cause: location_mismatch`, `refusal`, the
  amount and currency, `full: true`, and `evidence`: `billing_country`, `ip_country`, `card_country`,
  `card_international`, `location`, `basis`, `mismatch`); `failed` when the provider did not take the refund.
- **A late report** of the same payment (a webhook or a poll after the refusal) changes nothing.

**Renewals.** A saved card (mandate) reported as Indian (`payment_mandate.international = false`) on a subscription not
in INR is **never charged**: the renewal becomes an approval (`pending_approval`, section 5) and the "Approve your
renewal" mail says why (mail key `billing.approve.why.location`, in the seven languages since 0.8.12). The subscription answers
`location_action: card_issued_in_india`, which drives a banner on the plan page. The customer either sets India in
Billing details and chooses the plan again (INR with GST), or approves the renewal with a card issued outside India. A
renewal or approval that is still paid with an Indian card in another currency is refused like a first payment
(refunded in full, the payment `failed`, no invoice), its mandate is marked Indian and an active subscription goes to
`pending_approval` with the same mail.

**Storage and retention** (migration 0860, expand-only, ED-64). `identity.billing_payment`: `billing_country`,
`ip_country`, `card_country` (ISO alpha-2), `location` (`india`, `abroad`; null before 0.8.3 or unpaid),
`location_basis`, `location_mismatch` (a partial index on `paid_at` where true). `identity.billing_invoice`:
`location_evidence` (jsonb `{billing_country, ip_country, card_country, card_international, location, basis,
mismatch}`), kept with the invoice. Since 0.8.14 (ED-112) the payment rows stay after the organisation purge too
(countries only, no personal data) and go with the invoices after 8 financial years; the evidence of a refused payment
also stays in the operator audit for the same period.

**The operator's view** ([operator-console.md](operator-console.md) sections 6a-1 and 6b). `payments[]` of
`GET /v1/operator/organisations/{id}/plan` (the console's **Payments...**) also lists the refused payments
(`status: refused`) and each payment's `location` (`OperatorPaymentLocation`: `billing_country`, `ip_country`,
`card_country`, `card_international`, `decided`, `basis`, `mismatch`; null before 0.8.3). `GET /v1/operator/funnel`
answers `location_mismatches` (`total`, `refused`) for the last 30 days (the **Sign-ups** page).

**Tests.** Unit `billing/location.test.ts` (the decision table, every combination of currency, card, billing and IP
country with only a non-INR payment refused, the recorded card country, country codes, the stored evidence; the
`IpCountryTable` over IPv4, IPv6 and IPv4-mapped addresses, reserved and unlisted addresses unknown) and
`cashfree/cashfree.test.ts` (`cardCountryOf`); e2e `test/billing/payment-location.e2e.test.ts` (section 8).

## 7. Webhooks

`POST /v1/billing/webhooks/{providerId}`: the provider's signature over the raw body first; the event id recorded once
per provider (`identity.payment_event`, no payload); the payment found by the provider's ids in our table and its state
**fetched** from the provider; `502` and nothing recorded when the provider cannot be reached.

Since 0.8.1 (AUDIT B.103):

- **Unsigned notices are never stored.** An event the provider sends without a signature (PayU's refund and eNACH
  notices: `WebhookFact.signed = false`) is answered `200` and not written, unless it names a refund we issued (our
  `atr...` reference, sent as PayU's refund token): then it is noted once against that refund's payment
  (`refund_noted_unsigned`) and changes nothing.
- **Limited per address.** `/v1/billing/webhooks/*`, `/v1/billing/checkout-return/*` and the deprecated Razorpay URL
  together: `BILLING_PUBLIC_MAX_PER_IP` (3,000) requests in a throttle window (`AUTH_THROTTLE_WINDOW_MINUTES`, 15) per
  address, in the shared throttle table (every replica counts the same), then `429` with `Retry-After`. More than three
  a second all day: a provider sends a few events per payment.
- **"Paid" needs the amount.** A fetched state `paid` without the amount (or the provider's payment id) is
  `amount_mismatch` / `unverified`, never a payment. Razorpay: paid only when `captured` (our orders capture
  automatically; `authorized` is pending, `refunded` before our confirmation is failed).
- **Mandates.** The state of a mandate event is asked of the provider where the adapter can (`fetchMandate`: Razorpay's
  token; the event id header is not signed and PayU's mandate hashes carry no timestamp), and a cancelled mandate never
  becomes active again from a webhook (`mandate_stays_cancelled`): a new mandate comes with a new payment.
- **Messages.** A provider's own error message never reaches a customer (`providerProblem` answers a generic text and
  logs it for the operators); the operator's Refund keeps it.

**Paid creations and the sweep** (0.8.1, AUDIT B.103). A paid sign-up or in-app "Create an organisation" CLAIMS its
subscription before anything is created (`claimForCreation`, `plan_subscription.claimed_at`: one UPDATE, only while it
has no organisation, is not abandoned, nothing of it was refunded and nobody claimed it in the last hour); the sweep of
unfinished sign-ups skips claimed rows, so the two exclude each other, and a failed creation releases the claim.
`confirm()` refuses a paid payment whose creation was abandoned or refunded, and `attach()` fails the creation when the
row is abandoned. A sign-up link extended past the sweep (resend, reopen) therefore changes nothing: the old payment is
refused, a new checkout pays again. Since AUDIT B.159 the sweep owes the refund in the claim's own transaction (an owed
`billing_refund`, section 6a, key `auto-unfinished-<payment id>`, so a provider's later "refund failed" finds it), and
a row it claimed but never finished (`refund_status` still empty an hour later: the process stopped or a step threw;
the console showed "cancelling" for ever) is finished by the next run.

**Mode of a provider.** Changing a provider's mode (test or live) is a key change: the authenticator code again, the
connection test reset, the provider disabled until tested and enabled again (operator audit
`provider_keys_changed` with the mode and status before and after).

## 8. Tests

`apps/api/test/billing/payments.e2e.test.ts` (the fake provider: provider CRUD, codes, encryption, routing, removal,
GST split, numbering under concurrency, renewals with an injected clock, approval, dunning, grace, lapse, cancel,
change plan, refund and credit note, webhook de-duplication per provider, isolation) and
`apps/api/test/billing/razorpay.e2e.test.ts` (Razorpay against `test/support/fake-razorpay.ts`),
`apps/api/test/billing/prices.e2e.test.ts` (0.8.0: the price list with the code and the audit log, the currency of a
paying country, an increase's notice then the renewals with the clock injected, a decrease, the customer's choice of
provider, an approval through another provider, Create an organisation; it prices only XTS, ISO 4217's test code, and
its own test countries, so the suites running beside it keep paying INR),
`apps/api/test/billing/cashfree.e2e.test.ts` (Cashfree against `test/support/fake-cashfree.ts`),
`apps/api/test/billing/payu.e2e.test.ts` (PayU against `test/support/fake-payu.ts`), `apps/api/test/billing/payments-review.e2e.test.ts` (0.8.1, AUDIT B.103: the security review's regression tests and the GST rule of a payment), `apps/api/test/billing/public-prices.e2e.test.ts` (0.8.1, AUDIT B.105: the public price list, the currency of a country as the checkout's, cache headers and ETag, CORS, the per-address limit; it prices only XBB and its own countries) and unit `public-prices.test.ts`, `apps/api/test/billing/plan-currency.e2e.test.ts` (0.8.2, AUDIT B.112: the reason of the currency, the tax note, card only and `upi` refused outside INR, Currencies accepted and a provider skipped for a currency it does not take, no payment option on a console-only server; it prices only XBC and its own countries XJ, XK, XL; since 0.8.3 its provider reports no card country), `apps/api/test/billing/payment-location.e2e.test.ts` (0.8.3, AUDIT B.114, section 6b: with `IP_COUNTRY_DB` set to the fixture `ip-country.fixture.csv`, whose RFC 5737 documentation addresses are India and the United States; an Indian card outside INR refunded in full with no invoice, nothing activated and `409 payment-location-mismatch`, then `location_refusal`, the audit with the evidence, the operator's refused payment and funnel count, and after India in Billing details the same card pays in INR with GST and the notice is gone; no card country and an Indian address refused; a foreign card outside INR an export with the evidence on the invoice; no card country with billing and address abroad an export; INR with an Indian card pays GST; INR with a foreign card gets the GST back with a note of the Indian billing country; UPI is Indian; INR with no card country and disagreeing billing and address stays India with the mismatch noted; a saved Indian card on a non-INR subscription turns the renewal into an approval with the mail's reason and `location_action`, and approving with the same card is refused and refunded; it prices only XBD and its own country), unit `location.test.ts` (0.8.3: the decision table and the IP database); unit tests `engine.test.ts` (0.8.2: methods and providers by currency), `prices.test.ts` (currency resolution, notice timing, the provider chosen),
`razorpay/razorpay.test.ts`, `cashfree/cashfree.test.ts`, `payu/payu.test.ts` (recorded fixtures), and since 0.8.4
`apps/api/test/billing/paddle.e2e.test.ts` (Paddle against `test/support/fake-paddle.ts`, [section 11](#11-paddle-the-merchant-of-record-outside-india-084-ed-89);
it prices only XBA and its own country XD) with unit `paddle/paddle.test.ts`. The engine's `runRenewals(now, { only })` scopes a
test's run to its own subscriptions (the e2e files share a database). Suites that add providers route only their own
test country (`BILLING_DEFAULT_COUNTRY`) and disable or remove them afterwards.

## 9. Cashfree (0.7.1)

Code: `apps/api/src/billing/adapters/cashfree.ts` (the adapter), `billing/cashfree/cashfree-api.ts` (the client),
`billing/cashfree/signatures.ts` (the webhook signature); web `apps/web/src/lib/plan/cashfree-checkout.ts`.

**The flow: Cashfree Subscriptions with an ON_DEMAND plan** (Payment Gateway API `/pg`, `x-api-version: 2025-01-01`;
sandbox `https://sandbox.cashfree.com/pg`, production `https://api.cashfree.com/pg`, chosen by the provider's mode).
Cashfree's recurring payments always go through its Subscriptions product: a mandate is a Cashfree "subscription" with a
plan. Of its two plan types, **PERIODIC** makes Cashfree run the billing schedule (amount, interval, first charge time,
its own retries), which would duplicate ours; **ON_DEMAND** has no interval and no `next_schedule_date`: Cashfree only
holds the mandate up to `plan_max_amount` and **we raise every charge**. So the plan is ON_DEMAND, given inline in the
create call (no plan objects of ours at Cashfree, no plan per price), and Cashfree owns nothing but the money.

1. **First payment** (`POST /pg/subscriptions`): our subscription id `at_<our payment id, 32 hex>`, the customer (name,
   email and a **mobile number**: Cashfree requires both; without a number the checkout answers `422 validation` on
   `/phone` before Cashfree is asked), `plan_details` ON_DEMAND with `plan_max_amount` = the renewal amount,
   `authorization_details` with `authorization_amount` = the first payment and `authorization_amount_refund: false`
   (the authorisation IS the first period's payment) and `payment_methods` `card` and `upi` (the console's "First
   payment by" narrows it; eNACH is left out: it authorises with 0 and takes days). Amounts at Cashfree are rupees, ours
   paise. The browser loads `https://sdk.cashfree.com/js/v3/cashfree.js` and calls `subscriptionsCheckout` with the
   `subscription_session_id` (`ProviderCheckout.session_id`, mode `ProviderCheckout.environment`). Cashfree's hosted
   subscription checkout supports no modal or frame (its FAQ): it opens **in a new tab**, and our page shows a small
   dialog ("Complete the payment at Cashfree": **I have paid**, **Cancel**, **Open the payment page again**). No
   `return_url` is set: the static web export cannot take the POST Cashfree sends to it.
2. **Verification**: Cashfree's subscription checkout hands the page **no signed answer** (cashfree.js only redirects;
   the return URL's `signature` never reaches our page), so the server does what a signature would prove and more: it
   fetches the subscription by OUR id (`GET /pg/subscriptions/{id}`) and its authorisation payment
   (`GET /pg/subscriptions/{id}/payments/{payment_id}`) with the secret key, and requires `SUCCESS`, our amount and
   currency, the subscription being ours, the amount not refunded. An unfinished payment is refused (`400
   payment-verification-failed`, nothing changes) and can be confirmed again; the signed `SUBSCRIPTION_AUTH_STATUS`
   webhook completes it when the page was closed. The mandate (the Cashfree subscription id is its token) is `active`,
   or `pending` while the bank approves it (`BANK_APPROVAL_PENDING`; the `SUBSCRIPTION_STATUS_CHANGED` webhook activates
   it).
3. **Renewal** (`POST /pg/subscriptions/pay`, `payment_type: CHARGE`): our payment id `at_<32 hex>` (also the
   `x-idempotency-key`), the amount, `payment_schedule_date` two days ahead in India's time (cards need T+2, UPI T+1;
   our scheduler asks 48 hours before the renewal date). Cashfree sends the pre-debit notification and debits on that
   day; the result comes by `SUBSCRIPTION_PAYMENT_SUCCESS` / `_FAILED` or by our hourly polling of the payment. A 4xx is
   a failed attempt (dunning as usual); a lost answer stays pending and is polled, never charged twice.
4. **Above INR 15,000** (and UPI AutoPay mandates are capped at INR 1,00,000 by NPCI): no automatic debit, the customer
   approves the renewal in a new checkout, which creates a new Cashfree subscription; the old one is cancelled
   (`POST /pg/subscriptions/{id}/manage`, `CANCEL`).
5. **Refunds** `POST /pg/subscriptions/{id}/refunds` (speed `STANDARD`: UPI takes no other); **cancel** = manage `CANCEL`.

Our references: a first payment's order is the Cashfree subscription id; a charge's order is
`<subscription id>:<payment id>`; every provider payment id is `<subscription id>:<Cashfree payment_id>` (Cashfree
addresses payments and refunds under their subscription).

**Webhooks** at `/v1/billing/webhooks/<provider id>`: `x-webhook-signature` = base64 HMAC-SHA256 of
`x-webhook-timestamp` + the raw body under the **secret key** (no separate webhook secret), compared in constant time;
the timestamp (milliseconds) must be within **5 minutes** of our clock (a replay of an old delivery is refused). Events
read: `SUBSCRIPTION_AUTH_STATUS`, `SUBSCRIPTION_PAYMENT_SUCCESS`, `_FAILED`, `_CANCELLED` (payment: its state is fetched),
`SUBSCRIPTION_STATUS_CHANGED` (the mandate: active, paused, cancelled), `SUBSCRIPTION_REFUND_STATUS` (noted); payloads
of versions 2025-01-01 and 2026-01-01 are read the same way. The event id is the SHA-256 of the body (a delivery
repeated by Cashfree is the same event).

**Connection test**: an authenticated read of a subscription that cannot exist (`404` = keys accepted, `401`/`403` =
refused).

**Set-up for the founder (Cashfree dashboard)**:

1. Open a Cashfree Payments merchant account in the company's name, complete the KYC, and ask Cashfree to activate
   **Subscriptions** (card standing instructions and UPI AutoPay) on it, in the sandbox first.
2. Merchant Dashboard > **Payment Gateway > Developers > API Keys**: generate the **test** app id and secret key (a
   sandbox app id starts with `TEST`).
3. Operator console > **Payment providers > Add provider > Cashfree**: Account **Test**, the app id, the secret key, your
   authenticator code. Copy the **webhook URL** it shows (`https://<api host>/v1/billing/webhooks/<provider id>`).
4. Merchant Dashboard > **Developers > Webhooks > Subscriptions**: add that URL, version **2025-01-01**, with the
   subscription events (authorisation status, payment success / failed / cancelled, status changed, refund status).
   Cashfree signs with the secret key you entered; there is nothing else to copy.
5. **Test connection**, then a rule in the availability list (for example INR / IN to Cashfree, or another country)
   and **Enable**.
6. Try it in **test mode**: a Starter checkout with a mobile number, Cashfree's sandbox simulator on the hosted page,
   **I have paid**; the plan changes and the invoice is issued. Run the live check (below) once with the sandbox keys.
7. Live: generate the production keys, add a second provider with Account **Live**, its webhook on the production
   dashboard, test, route, enable (keys are typed into the console only, never into a chat or an email).

**The opt-in live check**: `apps/api/scripts/cashfree-live-test.mjs` runs the api's own adapter against Cashfree's
sandbox (connection, a subscription with an ON_DEMAND plan fetched back, an unpaid checkout refused, the webhook
signature, cleanup). The keys come from environment variables only, a production app id is refused, nothing of them is
printed; never part of CI:

```bash
pnpm --filter @assettracker/api build
CASHFREE_LIVE_TEST=1 CASHFREE_APP_ID=TEST... CASHFREE_SECRET_KEY=... node apps/api/scripts/cashfree-live-test.mjs
```

**Not verified without sandbox keys** (built from Cashfree's API reference and recorded shapes): that Cashfree answers
`404` to the connection test's read with good keys; the exact shape of the authorisation payment of a card mandate
(`payment_method.card` with a masked number); that the authorisation amount of a kept (non-refunded) card or UPI
mandate is collected as a payment; Cashfree's answer to cancelling a never-authorised subscription.

**Mobile number** (0.7.2, section 2a): the paid sign-up and Create organisation ask for it when Cashfree is chosen
(`phone_required`); in the app, the number in **Billing details** (else the one given at the paid sign-up) is used. The
approval of a renewal falls back to the number given at the first checkout.

## 10. PayU India (0.7.1, ED-85 phase 2)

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
interval 1, start today, end in 10 years, India dates), `enforce_paymethod` (the customer's choice in our page, 0.7.1: card = `creditcard|debitcard`, UPI AutoPay = `upi`,
checked by the engine against `mandateMethods()` and, for a card, a mobile number; else the console's card-only /
UPI-only setting; else `creditcard|debitcard|upi`, or `upi` without a mobile number). The **hash is computed on the server**:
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
notifies the customer (cards: an invoice; UPI: the UPI app). So the adapter declares `preDebitNoticeHours()` = 48 and the scheduler asks a PayU renewal 96 hours ahead
(`BILLING_DEBIT_LEAD_HOURS` + 48); `chargeMandate` sends
the pre-debit notification with the debit date and answers `pending` with the scheduled debit's reference
(`si.<authpayuid>.<paise>.<time>.<method>` in `provider_payment_id`). The polling of pending payments
(`fetchPayment`, hourly) makes the debit **`si_transaction`** once 48 hours have passed (a new unique txnid, which is
also the card's `invoiceDisplayNumber` of the notification; UPI never at NPCI's peak hours 10:00-13:00 and
17:00-21:30 India time), then reads `verify_payment`. Cards are usually captured at once; UPI resolves in minutes
(webhook or the next poll). A txnid is never debited twice (PayU refuses a duplicate; the poll first asks
`verify_payment`). The debit so lands about 48 hours before the renewal date (the hourly poll: up to an hour later),
leaving the retries their time before the period ends. Above INR 15,000: never debited automatically (`autoDebitLimit`), "Approve your renewal" as for Razorpay.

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
to the same URL. (4) Test connection, a rule in the availability list, Enable. (5) Pay once on the test page (test card
5123456789012346, 05/30, CVV 123, OTP 123456; or `test@upi`). Live: add a second provider with mode **Live** and the
live keys, then route to it.

**Live check.** `PAYU_LIVE_TEST=1 PAYU_ENV_FILE=/path/outside/the/repo/payu-test.env node apps/api/scripts/payu-live-test.mjs`
(after `pnpm build`; the file holds `PAYU_MERCHANT_KEY` and `PAYU_SALT` of a test account; skips without them; test
host only; prints no secret). It posts a real SI checkout form to test.payu.in (PayU must accept the hash) and checks
a flipped hash is refused, the reverse hash both ways, and PayU's answers to a pre-debit notification, a refund and a
revoke for unknown ids (refused by PayU, not by the hash). Run on 2026-12-14 against PayU's public test merchant:
9 of 9. Not covered without a real test account and a payment by hand: the answer PayU posts back after a real
payment (whether `si_details` changes the reverse hash: the docs say not), a real mandate, a debit, a webhook.

## 11. Paddle, the Merchant of Record outside India (0.8.4, ED-89)

Code: `apps/api/src/billing/adapters/paddle.ts` (the adapter), `billing/paddle/paddle-api.ts` (Paddle's REST API over
the outbound client), `billing/paddle/signatures.ts` (the webhook signature), the engine's Merchant of Record paths
(`engine.service.ts`: `externalPayment`, `followExternalSubscription`, `changeExternal`, `externalInvoices`); web
`apps/web/src/lib/plan/paddle-checkout.ts`. Sources: Paddle Billing's API reference and guides at
[developer.paddle.com](https://developer.paddle.com/api-reference/overview), API version 1, read 2026-12-16 (each link
below).

**The model: an externally billed subscription.** Razorpay, Cashfree and PayU only take money: our engine charges the
saved mandate and we issue the GST invoice. **Paddle is a Merchant of Record**: Paddle sells to the customer, runs the
subscription (renewals, retries, cancellation), charges and files the customer's VAT or sales tax, and issues the
invoice. So a Paddle subscription of ours is `billed_externally` (migration 0870):

| | Our providers (India) | Paddle (outside India) |
| --- | --- | --- |
| Who sells | We do | Paddle |
| Renewals | our hourly job charges the mandate | Paddle; we record its `transaction.completed` (our job never charges; `next_charge_at` null) |
| Failed renewal | our retries, then the grace | Paddle retries; its `subscription.past_due` starts our grace |
| Invoice | our GST tax invoice | Paddle's (with the local tax); listed with ours, `issuer: paddle` |
| Refund | through the provider, our credit note | a Paddle adjustment, Paddle's credit note |
| Cancel, change plan | ours | through Paddle's subscription API, then ours |

**Credentials** (Payment providers > Add provider > Paddle): the **client-side token** (public: Paddle.js opens the
checkout with it; "Limited to opening checkouts, previewing prices, and previewing transactions"; `test_...` in the
sandbox, `live_...` in production: it sets the mode), the **API key** (secret, `pdl_sdbx_apikey_...` /
`pdl_live_apikey_...`, sent as `Authorization: Bearer`, [authentication](https://developer.paddle.com/api-reference/about/authentication))
and the **notification secret** (secret, the notification destination's `pdl_ntfset_...` key). Base URL by mode:
`https://sandbox-api.paddle.com` or `https://api.paddle.com`, `Paddle-Version: 1`
([versioning](https://developer.paddle.com/api-reference/about/versioning)). Errors read
`{ error: { type, code, detail } }` ([errors](https://developer.paddle.com/api-reference/about/errors)); a 4xx shows
Paddle's `detail` to the operator only. **Test connection**: `GET /event-types`, then the two **products** of our plans
(Starter, Pro): found by our `custom_data.asset_tracker_plan` or created once (`POST /products`, tax category `saas`
unless the operator chose another, [create a product](https://developer.paddle.com/api-reference/products/create-product):
"Selected tax category must be enabled on your Paddle account"); their ids are kept in the provider's settings
(`product_ids`, shown in the console).

**Prices: no catalog sync.** Each checkout's transaction carries our price list's price as a **non-catalog price**
("Charge for an item without adding it to your product catalog by passing price or product attributes",
[bill for custom items](https://developer.paddle.com/build/transactions/bill-create-custom-items-prices-products)):
`unit_price` (our amount in minor units, our currency), `billing_cycle` (month or year), `tax_mode: external` (our
prices are before tax: Paddle adds the customer's tax), `product_id` of the plan. A price change in the console applies
to the next checkout at once. Paddle's catalog prices (one base price plus overrides per country) would need a sync job
per currency; rejected.

**Routing.** Paddle takes its supported currencies except INR ("Currencies accepted": USD, EUR, GBP when not set; up to
its 32 others). For a paying country outside India Paddle is offered **first** (preselected) when the availability list
offers it; in India never.

**Checkout** ([create a transaction](https://developer.paddle.com/api-reference/transactions/create-transaction),
[Paddle.Checkout.open](https://developer.paddle.com/paddlejs/methods/paddle-checkout-open)):

1. Before anything is recorded, a customer the evidence already places in India is refused (`409
   payment-location-mismatch`, "Nothing was charged"): the billing country India, the client address's country India
   (`IP_COUNTRY_DB`, section 6b), or the organisation's last payment made with a card issued in India.
2. `POST /transactions`: the item, `currency_code`, `collection_mode: automatic`, `custom_data` with OUR references
   (`at_subscription`, `at_payment`, `at_tenant`). No customer or address: "The created transaction is `draft`. Pass it
   to a checkout to capture customer and address information." The API answers `checkout.provider: paddle`,
   `order_id` (the `txn_...`), `key_id` (the client-side token) and `environment` (`sandbox` or `production`).
3. The web loads `https://cdn.paddle.com/paddle/v2/paddle.js`, calls `Paddle.Environment.set('sandbox')` for a test
   account, `Paddle.Initialize({ token })` once, then `Paddle.Checkout.open({ transactionId, settings: { displayMode:
   'overlay', locale }, customer: { email } })`. Paddle's overlay asks the customer's email, country (and postcode where
   needed) and payment method (cards, PayPal, wallets: Paddle's choice), and shows the local tax on top of our price.
4. On `checkout.completed` the page confirms with `POST /v1/plan/checkout/confirm` `{ checkout_id }`: the API fetches
   the transaction with the API key (`include=address`; never the browser's word): `paid` or `completed`, our currency,
   `details.totals.subtotal` = our amount. A confirmation that comes before Paddle finished is asked again a few times;
   the signed `transaction.completed` completes it anyway. "When ... an automatically-collected transaction is
   `completed`, Paddle automatically creates a related subscription": its `sub_...` is our mandate's token
   (`subscription.created` links it when the transaction answered first).
5. Paid: our subscription is active for Paddle's billing period, the plan row written, the payment keeps Paddle's
   invoice number, its total with tax and the customer's country Paddle collected; **no GST invoice of ours**. That
   country is location evidence like the billing country (section 6b): **India refuses the payment**: refunded in full
   through Paddle (a `full` adjustment), Paddle's subscription cancelled at once, nothing activated, the plan page's
   location notice.

**Webhooks** at `/v1/billing/webhooks/<provider id>` ([overview](https://developer.paddle.com/webhooks/overview),
[signature](https://developer.paddle.com/webhooks/signature-verification)): `Paddle-Signature: ts=<unix seconds>;h1=<hex>`
where `h1` is HMAC-SHA256 of `<ts>:<raw body>` under the notification secret, compared in constant time (several `h1`
during a secret rotation: any may match); `ts` within **5 minutes** (Paddle's SDKs use 5 seconds; the event id is
recorded once per provider and the state always fetched, so a replay inside the window changes nothing). Envelope
`event_id` (`evt_...`, our event id), `event_type`, `data`. Read:

| Event | What happens |
| --- | --- |
| `transaction.completed`, `transaction.paid` | the transaction fetched; our first payment paid; a renewal (Paddle's `subscription_recurring`, no payment of ours yet) recorded as the renewal payment of Paddle's `billing_period` (unique per subscription and period) and paid: the period moves, a late one recovers from the grace |
| `transaction.payment_failed`, `transaction.past_due` | fetched; nothing recorded (Paddle retries) |
| `subscription.created` / `.activated` / `.updated` / `.resumed` | fetched; links the mandate if needed; a cancellation or pause scheduled at Paddle (its customer portal) ends ours at the period end; one removed there is removed here |
| `subscription.past_due` | fetched; our grace starts (`BILLING_PAYMENT_GRACE_DAYS` from the period end; the Administrators' notice and the mail); the plan page links Paddle's "update payment method" page (`management_urls`, a temporary link fetched with each page load) |
| `subscription.canceled`, `subscription.paused` | fetched; ours ends at the period end (then Free); in the grace, ours lapses when the grace ends |
| `adjustment.created`, `adjustment.updated` (`action: refund`) | the refund's status: `pending_approval` pending, `approved` processed, `rejected` / `reversed` failed (the amount released) |

Paddle retries a delivery (sandbox 3 times in about two minutes, live up to 60 over about two days) and does not
guarantee the order ([respond to webhooks](https://developer.paddle.com/webhooks/about/respond-to-webhooks)); since the
state is fetched each time, order does not matter. Our renewal job gives Paddle's renewal **24 hours** after the period
end before our grace starts (a webhook that arrives a bit late does not mail "payment failed"); when the grace lapses,
Paddle's subscription is cancelled at once (it must not collect for a plan that is Free).

**Cancel** (the customer's Cancel subscription): `POST /subscriptions/{id}/cancel` with `effective_from:
next_billing_period` first ("Its status remains active until after the effective date";
[cancel](https://developer.paddle.com/api-reference/subscriptions/cancel-subscription)); Paddle refusing or unreachable:
`502`, nothing changed. A refused payment or a lapse cancels `immediately` (a paused one "can only be canceled with
immediately"). **Change plan** on a live Paddle subscription: `PATCH /subscriptions/{id}` with the complete item list
(our price for the new plan's product) and `proration_billing_mode: prorated_next_billing_period`
([update](https://developer.paddle.com/api-reference/subscriptions/update-subscription)): Paddle works out the
difference and bills it with the next renewal (nothing is charged now, so nothing can fail now); the API answers the
new plan at once (no checkout). Refused while past due ("You can't update a subscription that's past_due") or while it
ends at the period end. Paying through another provider or currency is a new checkout that replaces the Paddle
subscription (cancelled at once, no proration), as for every provider.

**Refunds** (the operator's Payments... > Refund...): an adjustment ([create an adjustment](https://developer.paddle.com/api-reference/adjustments/create-adjustment)):
the whole payment `type: full` (the grand total, Paddle's tax included, goes back); a part `type: partial` on the line
item, the amount with its tax in proportion (our amount x grand total / subtotal). "Must be approved by Paddle in most
cases": the refund stays `pending` until `adjustment.updated`; sandbox refunds are approved "every ten minutes". Paddle
issues the credit note (no CN/... of ours); the customer's invoice list marks the payment `credited`.

**The customer's invoices**: `GET /v1/plan/invoices` lists Paddle's invoice of each paid Paddle payment with ours
(`issuer: paddle`, Paddle's number, `amount` its total with tax, `amount_taxable` our price, our GST columns 0,
`supply_type: export`: for us the sale to Paddle, the Merchant of Record, is an export of services;
`place_of_supply` the customer's country). `GET /v1/plan/invoices/{id}/pdf` fetches the PDF from Paddle
(`GET /transactions/{id}/invoice`: "not a permanent link. It expires after an hour",
[get the invoice PDF](https://developer.paddle.com/api-reference/transactions/get-transaction-invoice)) and streams it.

**Web.** Paddle's overlay is an iframe from `buy.paddle.com` (`sandbox-buy.paddle.com`); the edge's
`Permissions-Policy: payment=` allows those two frames (Apple Pay, Google Pay). The web has no script policy yet; when
SR-16 adds one it must allow `script-src https://cdn.paddle.com`, `frame-src https://buy.paddle.com
https://sandbox-buy.paddle.com` and `connect-src https://*.paddle.com` (Paddle publishes no official list: check the
browser console against the sandbox).

**Set-up for the founder (Paddle dashboard)**, sandbox first ([sandbox-vendors.paddle.com](https://sandbox-vendors.paddle.com)),
then the live account after Paddle approved the business:

1. Open the Paddle account in the company's name (sandbox: at once; live: Paddle reviews the business and the website,
   which must show the prices, the terms, the privacy policy and a refund policy).
2. **Checkout > Checkout settings > Default payment link**: the web app's address (for example
   `https://app.axemtra.com/settings/plan`). "You must set your default payment link to start selling with Paddle. You
   can't create transactions without it" ([default payment link](https://developer.paddle.com/build/transactions/default-payment-link)).
   Live: add the domain under **Paddle > My account > Settings > Website approval** and wait for the approval (each
   subdomain needs its own; the sandbox needs none).
3. **Developer tools > Authentication**: create an **API key** (permissions: transactions, subscriptions, adjustments,
   products, customers and addresses read; transactions, subscriptions, adjustments, products write; event types read)
   and a **client-side token**.
4. Operator console > **Payment providers > Add provider > Paddle**: the client-side token, the API key, a placeholder
   for the notification secret until step 6, the **tax category** (`saas`, or `standard` if `saas` is not enabled on the
   account), your authenticator code. Copy the **webhook URL** it shows
   (`https://<api host>/v1/billing/webhooks/<provider id>`).
5. **Developer tools > Notifications > New destination**: that URL, type webhook, the events `transaction.completed`,
   `transaction.paid`, `transaction.payment_failed`, `transaction.past_due`, `subscription.created`,
   `subscription.activated`, `subscription.updated`, `subscription.past_due`, `subscription.paused`,
   `subscription.resumed`, `subscription.canceled`, `adjustment.created`, `adjustment.updated`.
6. Copy the destination's **secret key** into the provider (**Change keys...**, the notification secret).
7. **Test connection** (it prepares the two products), **Currencies accepted** (USD, EUR, GBP, ...), a rule in the
   availability list for those currencies (no country, or the countries wanted), the prices in **Prices**, **Enable**.
8. Try it in the sandbox: a Starter checkout from an organisation whose billing country is abroad, Paddle's test card
   `4242 4242 4242 4242` in the overlay; the plan changes, Paddle's invoice appears under **Invoices**; then
   Payments... > Refund... in the console. Run the live check below with the sandbox keys.
9. Live: a second provider with the live token, key and destination (keys are typed into the console only).

**The opt-in live check**: `apps/api/scripts/paddle-live-test.mjs` runs the api's own adapter against Paddle's sandbox
(the connection and the products, a transaction with a non-catalog price fetched back with our references, an unpaid
transaction refused by our verification and by the invoice call, the webhook signature both ways, a stale timestamp).
Keys from environment variables only, live keys refused, nothing printed; never part of CI:

```bash
pnpm --filter @assettracker/api build
PADDLE_LIVE_TEST=1 PADDLE_API_KEY=pdl_sdbx_apikey_... PADDLE_CLIENT_TOKEN=test_... \
  PADDLE_WEBHOOK_SECRET=pdl_ntfset_... node apps/api/scripts/paddle-live-test.mjs
```

**Not verified until the sandbox exists** (built from the API reference; the fake answers its documented shapes):
that a transaction with a non-catalog price for a catalog product (and `tax_mode: external`) is accepted as sent and
its subscription renews at that price; that an API-created transaction's `custom_data` is copied to the subscription
(documented for Paddle.js checkouts; we also find it by the mandate); that `transaction.completed` carries
`subscription_id`; the exact `payments[].method_details` (the card label); whether a partial adjustment's amount
includes the tax; Paddle's answer to cancelling an already cancelled subscription (we fetch first); Paddle.js's hosts
for a script policy; the overlay's behaviour inside our page (the mock build stands in for it).

## 12. Stripe, for customers outside India (0.8.7, ED-99)

Code: `apps/api/src/billing/adapters/stripe.ts` (the adapter), `billing/stripe/stripe-api.ts` (Stripe's REST API over
the outbound client, form-encoded, `Stripe-Version: 2024-06-20`, an `Idempotency-Key` on every POST),
`billing/stripe/signatures.ts` (the webhook signature); the engine's externally billed paths shared with Paddle; web
`apps/web/src/lib/plan/hosted-checkout.ts` (`goToRedirectCheckout`). Tests: `test/billing/stripe.e2e.test.ts` against
`test/support/fake-stripe.ts`, `src/billing/stripe/stripe.test.ts`. Sources: Stripe's API reference and guides at
[docs.stripe.com](https://docs.stripe.com/api), read 2026-12-18 (each link below). Decision: ED-99.

**Who it is for (founder decision 2026-12-18).** Stripe is a provider for customers **outside India** only, next to
Paddle. A customer the evidence places in India (billing country, the client address's country, the card of the last
payment, INR) is never offered Stripe and is refused before anything is recorded; a payment Stripe reports made with
a card issued in India is refunded in full and its subscription cancelled (section 6b). INR is not a Stripe currency
(`STRIPE_CURRENCIES`), so the RBI e-mandate rules for Indian cards (section 5) never apply to Stripe: later, if ever.

**The model: externally billed, but we are the seller.** Stripe Billing runs the subscription (Stripe Checkout takes the
first payment and saves the card; Stripe charges each renewal and retries a failed one), like Paddle. Unlike Paddle,
Stripe is **not** a Merchant of Record: we sell, so every payment gets **our** invoice and every refund our credit note.

| | Our Indian providers | Paddle (outside India) | Stripe (outside India) |
| --- | --- | --- | --- |
| Who sells | We do | Paddle | We do |
| Renewals | our hourly job charges the mandate | Paddle; we follow its webhooks | Stripe; we record its `invoice.paid` (our job never charges; `next_charge_at` null) |
| Failed renewal | our retries, then the grace | Paddle retries; `past_due` starts our grace | Stripe retries (Smart Retries); `customer.subscription.updated` with `past_due` starts our grace; the customer pays on Stripe's hosted invoice page |
| Invoice | our GST tax invoice | Paddle's (with the local tax) | **ours**: an export of services (section 6), our series, with Stripe Tax's amount shown apart when it is on |
| Refund | through the provider, our credit note | a Paddle adjustment, Paddle's credit note | a Stripe refund of the charge, **our** credit note |
| Cancel, change plan | ours | through Paddle | through Stripe's subscription API, then ours |

In code: `EXTERNALLY_BILLED_KINDS = ['paddle', 'stripe']` (the provider runs the subscription),
`MERCHANT_OF_RECORD_KINDS = ['paddle']` (the provider invoices), `ABROAD_ONLY_KINDS = ['paddle', 'stripe']` (never in
India: refused before the checkout, filtered out of the availability list for India by `preferMerchantOfRecord`).

**Credentials** (Payment providers > Add provider > Stripe): the **publishable key** (public, `pk_test_...` /
`pk_live_...`: it sets the mode; Stripe Checkout needs no Stripe.js, so the page only follows `redirect_url`), the
**secret key** (`sk_...`, or better a **restricted key** `rk_...` with write access to Checkout Sessions, Products,
Subscriptions and Refunds and read access to Invoices, Charges and the account; [API keys](https://docs.stripe.com/keys))
and the webhook endpoint's **signing secret** (`whsec_...`). A secret key of the other mode than the publishable key
fails Test connection. The setting **Stripe Tax** (`settings.stripe_tax`, off by default) and **Currencies accepted**
(USD, EUR, GBP when nothing is ticked; any of `STRIPE_CURRENCIES`, never INR).

**Test connection.** `GET /v1/account` (its `country` and `default_currency` are kept in the settings and shown in the
console; a restricted key without that permission is tolerated), then the two products of our plans found by
`metadata.asset_tracker_plan` (`GET /v1/products?active=true&limit=100`: the Search API is not available to Stripe India
accounts) or created once (`POST /v1/products`, `tax_code: txcd_10103001`, "Software as a service (SaaS) - business
use", [tax codes](https://docs.stripe.com/tax/tax-codes)), kept as `settings.product_ids`.

**Prices: inline price data on each checkout.** Like Paddle's non-catalog prices: each Checkout Session carries our price
list's amount in its currency (`line_items[0][price_data]`: `currency`, `product`, `unit_amount`,
`recurring[interval]` month or year, `tax_behavior: exclusive`) for the plan's product
([price_data](https://docs.stripe.com/api/checkout/sessions/create#create_checkout_session-line_items-price_data)).
Nothing to synchronise when a price changes.

**Checkout.** `POST /v1/checkout/sessions` with `mode: subscription`, `client_reference_id` (our payment id),
`customer_email`, `billing_address_collection: required` (the customer's country for the location evidence and Stripe
Tax), `automatic_tax[enabled]=true` only when Stripe Tax is on, OUR references in `metadata` and
`subscription_data[metadata]` (`at_subscription`, `at_payment`; the subscription carries them, so its first invoice
finds our payment even when it arrives first), `subscription_data[description]` saying Stripe's invoice is a payment
record only, and `success_url` / `cancel_url` back to Settings > Plan and billing (or `/signup/payment-return/` for a
paid creation) with `?checkout=<id>&provider=stripe&result=paid|failed`. The API answers `redirect_url` (the session's
`url`); the browser goes there and comes back; the page confirms with our checkout id and the server FETCHES the
session (`expand[]=invoice.charge`): `complete` and `paid`, our currency, the invoice's `subtotal` = our amount before
tax. A paid creation uses the same way back as PayU (the call is sent again with `checkout_id`).

**Webhooks** (Stripe Dashboard > Developers > Webhooks > Add endpoint, our URL `/v1/billing/webhooks/<id>`; events
`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
`checkout.session.expired`, `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`,
`invoice.payment_action_required`, `customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `refund.created`,
`refund.updated`, `refund.failed`, `charge.refunded`). The signature: `Stripe-Signature: t=<unix>,v1=<hex>[,v1=...]`,
HMAC-SHA256 of `<t>.<raw body>` under the whole signing secret; any `v1` may match (two while a secret is rolled), `v0`
is ignored, a timestamp more than 5 minutes away is refused
([signatures](https://docs.stripe.com/webhooks#verify-manually)). Each event once per provider (its `evt_` id), the
state always FETCHED again (out of order or replayed events change nothing). What each does:

- `checkout.session.completed`: the first payment (as the page's confirmation would).
- `invoice.paid` / `invoice.payment_succeeded`: a `subscription_create` invoice pays our first payment (by its
  subscription's `at_payment`); a `subscription_cycle` (or `subscription_update`) invoice is recorded as the renewal
  payment of the period it bills, with **our invoice** (the payment is `invoice.id`).
- `invoice.payment_failed` / `invoice.payment_action_required`: nothing recorded (Stripe retries); the customer sees
  Stripe's hosted invoice page as **Update payment method**.
- `customer.subscription.updated`: `past_due` starts our grace; `cancel_at_period_end` schedules or undoes our
  cancellation; `canceled` / `unpaid` / `paused` end it at the period end (or the grace).
- `refund.*` and `charge.refunded`: the refund's state (`succeeded` -> processed, `failed` / `canceled` -> failed).

**Amounts and tax.** Our payment's `amount_total` is our price (Stripe's `subtotal`); `provider_amount_total` is what
Stripe charged (`amount_paid`, with Stripe Tax's tax). Our invoice is an **export of services** (a customer outside
India paying in foreign exchange): zero-rated under a Letter of Undertaking ("IGST @ 0% (export of services under LUT,
without payment of IGST)"), place of supply "Outside India", SAC `BILLING_SAC_CODE` (998314), in the payment's
currency and the organisation's language. Without a LUT for the year the accountant sets
`BILLING_EXPORT_UNDER_LUT=false`: the IGST is then taken out of the price paid (which does not change) and printed as
"IGST @ 18% (export of services with payment of IGST)", for a refund claim. **Stripe Tax** on: Stripe adds the
customer's local VAT or sales tax where the Stripe account is registered for it (`automatic_tax`); our invoice shows
it apart ("Tax of the customer's country, calculated and collected through Stripe Tax: VAT 19% (DE)" and "Total
charged"), stored as `billing_invoice.foreign_tax_amount` / `foreign_tax_label` (migration 0990), and a credit note
takes its share. We never claim to file a foreign tax: registering and filing abroad stays the company's, with its
accountant (ED-99). No INR value is stored: if the GST return needs the rupee value of an export invoice, the
accountant converts with the CBIC rate of the day (a later improvement).

**Stripe's own invoices and emails.** A subscription in Stripe makes Stripe Invoice objects; we use them as payment
records only. So customers never receive two different invoices, the founder turns off in the Stripe Dashboard:
Settings > Customer emails (successful payments, refunds) and Billing > Subscriptions and emails (finalized invoices,
upcoming renewals; keep "failed payment" emails off as well, our mails say it). The only Stripe page a customer may see
with an invoice on it is the hosted page of a failed renewal; its description says our invoice is the tax invoice.

**Refunds** (operator console, Payments... > Refund...): `POST /v1/refunds` on the invoice's charge with
`metadata[at_refund]` and the idempotency key `at-refund-<our refund id>`; a full refund of our price refunds the whole
charge, a partial one its share of what Stripe charged (our part and Stripe Tax's in proportion); our credit note at
once, the refund `pending` until Stripe says `succeeded` (or `failed`).

**Cancel and change plan.** Cancel: `POST /v1/subscriptions/<id>` with `cancel_at_period_end=true` (Stripe unreachable:
`502`, nothing changes). Change plan within the same billing period: the subscription's item gets the new
`price_data` with `proration_behavior: create_prorations` (the difference on the next invoice). Monthly <-> yearly is a
new checkout that replaces the subscription once paid (Stripe would otherwise start a new period and bill at once).
A lapse after the grace cancels Stripe's subscription at once (`DELETE /v1/subscriptions/<id>`).

**Set-up (the founder; FOUNDER-TODO section 4, "Stripe").**

1. The account: Stripe India by invitation with international (export) payments, or an entity abroad (ED-99). Ask
   Stripe for international card payments, the currencies wanted (USD, EUR, GBP, ...), and how payouts in foreign
   currencies reach the bank (INR conversion, the purpose code and FIRC for exports).
2. Test mode first: Developers > API keys: the publishable key and a restricted key (permissions above).
3. Developers > Webhooks > Add endpoint: our URL from the console's done step, the events above; copy the signing
   secret.
4. Settings > Customer emails and Billing > Subscriptions and emails: Stripe's invoice and receipt emails off.
5. Stripe Tax: off at first. Turn it on only after the accountant decided where to register (Stripe Dashboard > Tax >
   Registrations), then tick **Stripe Tax** on the provider.
6. Operator console: Add provider > Stripe, Test connection (it prepares the products), Currencies accepted, a rule in
   the availability list (Paddle and Stripe can both be offered for a country; the customer chooses in "Pay with"),
   Enable.
7. Try it: a Starter checkout from an organisation abroad, Stripe's test card `4242 4242 4242 4242`, our invoice under
   Invoices; a refund from the console. With the API running locally, forward the events with the Stripe CLI:

```bash
stripe login
stripe listen --forward-to http://localhost:3000/v1/billing/webhooks/<provider id>
# use the whsec_... it prints as the provider's signing secret while testing locally
stripe trigger invoice.payment_failed   # optional: Stripe's own test events (not our subscriptions: ignored)
```

**The opt-in live check**: `apps/api/scripts/stripe-live-test.mjs` runs the api's own adapter against Stripe's test
mode (the account and the products, a Checkout Session fetched back with our references, an unpaid session refused by
our verification and expired, the webhook signature, a stale timestamp). Keys from environment variables only, live
keys refused, nothing printed; never part of CI:

```bash
pnpm --filter @assettracker/api build
STRIPE_LIVE_TEST=1 STRIPE_SECRET_KEY=sk_test_... STRIPE_PUBLISHABLE_KEY=pk_test_... \
  STRIPE_WEBHOOK_SECRET=whsec_... node apps/api/scripts/stripe-live-test.mjs
```

**Not verified until a Stripe account exists** (built from the API reference; the fake answers its documented shapes):
that inline `price_data` with `recurring` in subscription mode renews at that price; the exact shapes of API version
2024-06-20 as Stripe sends them to an account pinned to another version (the parser also reads the newer `parent`
shape); the order of the first events in real life; Stripe Tax's `total_tax_amounts` labels; a restricted key's exact
permissions; the customer emails' switches; whether a Stripe India account may take these currencies and how its
payouts arrive; Smart Retries' timing against our 7-day grace.
