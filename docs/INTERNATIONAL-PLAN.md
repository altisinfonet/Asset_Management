# International plan

_Decided 2026-12-15 by the founder (plan decision 37). Status (2026-12-16): steps 1 to 3 released (0.8.0 to 0.8.2);
step 4, Paddle as the Merchant of Record, **built without a Paddle account** (unreleased, in 0.8.4; ED-89,
[payments.md section 11](engineering/payments.md#11-paddle-the-merchant-of-record-outside-india-084-ed-89)): it goes
live once the sandbox check passed with the client's Paddle account (FOUNDER-TODO)._

Asset Tracker is sold **worldwide**, not only in India. Everything we build from now on assumes customers in any
country, in their language and their currency. This page is the plan for getting there: what changes, in which order,
and what the founder has to provide.

## 1. The decisions

| Topic | Decision |
| --- | --- |
| Market | Global. India stays a first-class market (GST, UPI, Indian providers), but nothing assumes India. |
| Languages | English, **Hindi**, **Spanish**, **French**, **German** and **Arabic** (right to left); **Bengali** since 0.8.12 (founder 2026-12-22, ED-106; Latin digits). More languages are added as translation files, without code changes. |
| Taxes outside India | A **Merchant of Record** (for example Paddle) sells to customers outside India on our behalf: it charges the right VAT or sales tax in every country, files it, and issues the invoice. In India we keep our own GST invoices (0.7.0). |
| Payment provider at checkout | The **customer chooses** from the providers the operator enabled for their country and currency; the operator's preferred one is listed first and preselected. This replaces "the customer never chooses" (0.7.0 routing rules). |
| Prices | A **price list in the operator console**: a fixed price per plan and billing period in each currency (for example INR, USD, EUR, GBP). The customer pays in their country's currency. A price change needs no release. |

## 2. What it means, area by area

### 2.1 Languages (web, phone, e-mails, invoices, website)

- **Web app.** All text is already in message files (English). Add a translation file per language, a language
  setting (the person's own choice, else the organisation's default, else the browser's), and a check in CI that no
  language misses a text.
- **Phone app.** Its text is written in the screens today. First move every text into message files (the same
  system as the web), then add the languages; the phone's own language is the default.
- **Arabic** reads right to left: the web and the phone layouts must mirror (menus, arrows, tables, the sidebar).
  Built after the left-to-right languages, as its own step.
- **E-mails and PDFs** (invitations, reminders, invoices, credit notes) in the recipient's language.
- **Dates, numbers and money** in the reader's format (already in place on the web: 15/12/2026 or 12/15/2026, 1,234.50
  or 1.234,50).
- **Import and export** accept a decimal comma and other date orders (Europe writes 1.234,50 and 15.12.2026).
- **API error messages** stay in English with a stable code; the web and the phone show their own translation of
  each code.
- **Public website and user guides**: the website in every language; the guides in English first, translated after
  the app.
- **How the translations are made.** A first draft by machine translation, then a review by a native speaker for
  each language before it is switched on. A language can be shown as "beta" until reviewed.

### 2.2 Prices per currency

- The plan prices move from the code into the database. The operator edits them in the console: per plan, per
  billing period, per currency, with the audit log and a 30-day notice to customers before an increase.
- The customer's currency comes from their billing country (India: INR; the euro countries: EUR; the United Kingdom:
  GBP; everyone else: USD, unless the operator adds more currencies).
- Existing subscriptions keep their price until the notice period ends.

### 2.3 Choosing the payment provider

- The routing rules become an **availability list**: for each country and currency, which providers are offered and
  in which order.
- At checkout the customer sees those providers (logo, name, the methods it takes such as card, UPI or PayPal) and
  picks one; the first is preselected. With only one, nothing to choose.
- Renewals always stay with the provider the customer chose (the saved payment method belongs to it).

### 2.4 Two ways of billing

| | India | Outside India |
| --- | --- | --- |
| Who sells | We do | The Merchant of Record (Paddle), or we do (Stripe, since 0.8.7) |
| Providers | Razorpay, Cashfree, PayU (built) | Paddle (built in 0.8.4 without an account, ED-89; the sandbox check pending); Stripe (built in 0.8.7 without an account, ED-99) |
| Invoice and tax | Our GST tax invoice and credit notes (built) | Paddle: its invoice with the local VAT or sales tax. Stripe: our invoice (an export of services), the local tax only if Stripe Tax is on |
| Renewals | Our scheduler charges the saved card or UPI AutoPay (built) | Paddle or Stripe renews; we follow its messages (webhooks) and update the plan |
| Refunds | Operator console, our credit note (built) | Operator console: through Paddle (its credit note) or Stripe (our credit note) |

The customer sees one Plan and billing page either way; the difference is who issues the invoice.

**Stripe, for customers outside India, next to Paddle** (founder decision 2026-12-18; amends "Stripe: an option for
later, not the first choice abroad" of 2026-12-16; built in 0.8.7 without an account, ED-99):

1. **Never for a customer in India.** India pays INR with GST through Razorpay, Cashfree or PayU. Stripe is refused for
   a customer the evidence places in India (billing country, connection, the last card, INR) by the code itself, not
   only by the operator's rules; an Indian card paying through Stripe is refunded in full.
2. **Next to Paddle abroad.** For each country and currency the operator offers Paddle, Stripe, or both (the customer
   then picks in "Pay with"). **Paddle** when we do not want to handle the customer's tax: it is the Merchant of Record
   and charges, files and invoices the local VAT or sales tax. **Stripe** when we are the seller: our own invoice for
   every payment (an export of services from India), and Stripe Tax can add the local tax where the company registers
   (the registrations and filings stay ours, with the accountant).
3. **Currencies:** USD, EUR, GBP and the other non-INR currencies of the Prices page; no INR through Stripe for now, so
   the RBI e-mandate rules for Indian cards are not needed for it (later, if ever).
4. **The account:** Stripe India by invitation with international (export) payments, or an entity abroad (for example a
   US company through Stripe Atlas). Both are possible; the founder asks Stripe for international payments, the
   currencies and how payouts arrive (FOUNDER-TODO). Stripe's own Merchant of Record service (Managed Payments) is
   generally available since 2026-04 but only for businesses in the US, Canada, the EU, the UK and a few other
   countries, not India (ED-99): an option only with an entity abroad.

| Customers | Provider | Who handles their tax |
| --- | --- | --- |
| India | Razorpay, Cashfree, PayU (built) | We do (GST, built) |
| Abroad | Paddle (step 4, built in 0.8.4) | Paddle |
| Abroad (since 0.8.7, next to Paddle) | Stripe | We do: our invoice (an export); Stripe Tax optional where we register |

### 2.5 Legal and compliance

- **Privacy:** GDPR (European Union) and UK GDPR besides India's DPDP Act: a privacy policy and terms for every
  market, a data processing agreement for business customers, a cookie notice on the public website, and the list of
  our sub-processors.
- **Where the data lives:** the Cloud stays in India for now (decision 35); European customers are served with the
  standard contractual clauses. A European region is a later option if large customers ask for it.
- **Tax IDs:** besides the Indian GSTIN, a customer can enter their VAT number or other tax ID (the Merchant of Record
  uses it for business customers).

### 2.6 The organisation: its country and its details

Researched 2026-12-15 (how Paddle, Stripe and workspace products such as Zoho and SmartSuite do it; web.dev and W3C
guidance on international addresses). The common pattern is two separate sets of details: **how the organisation
works** (used every day, by everybody) and **who pays** (used only for billing and tax).

**How the organisation works** (Settings > Organisation; asked once in the set-up guide):

| Setting | Why | Default |
| --- | --- | --- |
| **Country** (new) | Starting point for every other default below; shown to the operator | From the browser at sign-up |
| Time zone (0.6.9) | Today, overdue, reports, reminder e-mails | From the browser |
| **Language** (new) | The organisation's default; each person can choose their own | From the browser |
| **Date and number format** (new) | 15/12/2026 or 12/15/2026, 1,234.50 or 1.234,50: follows a regional format such as English (India) or German (Germany), each person can override | From the country and language |
| **First day of the week** (new) | Calendars and weekly reports | Monday, Sunday in the US and a few others |
| **Financial year start** (new) | Depreciation and yearly reports: India and the UK start in April, Australia in July, most countries in January | From the country |
| Currency of asset values (exists) | Purchase prices and depreciation (not the plan's price) | From the country |

Each person keeps their own language, regional format and time zone (as for time zones since 0.6.9). Changing any of
these never changes stored data. Sites in other countries keep their own address (a location already has one); a
time zone per site is a later option.

**Who pays** (Settings > Plan and billing > Billing details; asked at the first payment):

- **Country** of the paying entity: it decides the currency of the plan price, the tax and which payment providers
  are offered. It can differ from the organisation's country (a school group paid by its head office abroad).
- **Address in that country's shape:** one or two street lines, city, postal code, and the state, province or region
  only where that country uses one (India, the US, Canada, Australia, Brazil, ...), with that country's words
  ("PIN code", "ZIP code", "postcode"). Any alphabet is accepted, no Latin-only checks.
- **Tax ID with its type:** GSTIN in India (checked as today), EU VAT number, UK VAT, Australian ABN, Canadian GST/HST
  and so on; optional for people and schools without one. Outside India the Merchant of Record checks it and applies
  the reverse charge for businesses.
- Legal name, invoice e-mail and mobile number (as today).
- **India** keeps today's form (state for CGST + SGST or IGST). **Outside India** the Merchant of Record's checkout
  also asks for what it needs (at least the country, and the postal code in some countries) and issues the invoice.

The operator console shows each organisation's country and paying country, and its filters gain both.

### 2.7 Phone app stores

The App Store and Google Play listings, screenshots and descriptions in every language.

## 3. The order of the work

| Step | Version | What | Needs from the founder |
| --- | --- | --- | --- |
| 1 | 0.8.0 | **Foundations:** the organisation's country, language, regional format, first day of the week and financial year (2.6); billing details for any country with tax IDs; the language setting on web and phone; the phone's texts moved into message files; the CI check; prices per currency in the console; the customer's choice of provider; import and export with other number and date formats. Everything still in English. | Nothing |
| 2 | 0.8.x | **Hindi, Spanish, French and German** on the web, the phone, the e-mails, the invoices and the website (machine draft, marked "beta" until reviewed). | A native-speaker reviewer per language |
| 3 | 0.8.x | **Arabic and right-to-left** layouts on the web and the phone. | An Arabic reviewer |
| 4 | 0.9.0 (built, unreleased in 0.8.4) | **Merchant of Record** for customers outside India (Paddle first): checkout, its webhooks, our plan following its subscription, refunds from the console. **Built** (ED-89): Paddle.js overlay checkout at our price list's price, renewals, past due, cancel and plan changes following Paddle, refunds as Paddle adjustments, Paddle's invoices in Plan and billing, a customer in India refused. Not yet run against a real Paddle sandbox. | A Paddle account (it needs the public website with prices, terms and a refund policy before it approves us) |
| 5 | with the launch | **Legal pages** for every market, the cookie notice, tax IDs, the store listings in every language. | The lawyer's review |

The Coolify staging server (decision 35) goes ahead whenever the server and the domain are ready; it does not wait for
this plan. The payments security review is done before step 4.

## 4. What changes in earlier decisions

- **Decision 33 / 36 (payment providers):** still true that providers only receive payments **in India**; outside
  India the Merchant of Record also sells and invoices. The customer now chooses the provider (was: the operator's
  routing rules decide).
- **Decision 34 (provisional rupee prices):** the prices become a price list per currency in the console.
- **ED-85 routing rules:** become the availability list (2.3).
