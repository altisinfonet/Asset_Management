# International plan

_Decided 2026-12-15 by the founder (plan decision 37). Status: planned, nothing built yet._

Asset Tracker is sold **worldwide**, not only in India. Everything we build from now on assumes customers in any
country, in their language and their currency. This page is the plan for getting there: what changes, in which order,
and what the founder has to provide.

## 1. The decisions

| Topic | Decision |
| --- | --- |
| Market | Global. India stays a first-class market (GST, UPI, Indian providers), but nothing assumes India. |
| Languages | English, **Hindi**, **Spanish**, **French**, **German** and **Arabic** (right to left). More languages are added as translation files, without code changes. |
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
| Who sells | We do | The Merchant of Record |
| Providers | Razorpay, Cashfree, PayU (built) | Paddle first (to be confirmed when built) |
| Invoice and tax | Our GST tax invoice and credit notes (built) | The Merchant of Record's invoice with the local VAT or sales tax |
| Renewals | Our scheduler charges the saved card or UPI AutoPay (built) | The Merchant of Record renews; we follow its messages (webhooks) and update the plan |
| Refunds | Operator console, our credit note (built) | Operator console, through the Merchant of Record |

The customer sees one Plan and billing page either way; the difference is who issues the invoice. Stripe as a direct
provider is no longer needed for customers abroad and stays "Coming soon".

### 2.5 Legal and compliance

- **Privacy:** GDPR (European Union) and UK GDPR besides India's DPDP Act: a privacy policy and terms for every
  market, a data processing agreement for business customers, a cookie notice on the public website, and the list of
  our sub-processors.
- **Where the data lives:** the Cloud stays in India for now (decision 35); European customers are served with the
  standard contractual clauses. A European region is a later option if large customers ask for it.
- **Tax IDs:** besides the Indian GSTIN, a customer can enter their VAT number or other tax ID (the Merchant of Record
  uses it for business customers).

### 2.6 Phone app stores

The App Store and Google Play listings, screenshots and descriptions in every language.

## 3. The order of the work

| Step | Version | What | Needs from the founder |
| --- | --- | --- | --- |
| 1 | 0.8.0 | **Foundations:** the language setting on web and phone; the phone's texts moved into message files; the CI check; prices per currency in the console; the customer's choice of provider; import and export with other number and date formats. Everything still in English. | Nothing |
| 2 | 0.8.x | **Hindi, Spanish, French and German** on the web, the phone, the e-mails, the invoices and the website (machine draft, marked "beta" until reviewed). | A native-speaker reviewer per language |
| 3 | 0.8.x | **Arabic and right-to-left** layouts on the web and the phone. | An Arabic reviewer |
| 4 | 0.9.0 | **Merchant of Record** for customers outside India (Paddle first): checkout, its webhooks, our plan following its subscription, refunds from the console. | A Paddle account (it needs the public website with prices, terms and a refund policy before it approves us) |
| 5 | with the launch | **Legal pages** for every market, the cookie notice, tax IDs, the store listings in every language. | The lawyer's review |

The Coolify staging server (decision 35) goes ahead whenever the server and the domain are ready; it does not wait for
this plan. The payments security review is done before step 4.

## 4. What changes in earlier decisions

- **Decision 33 / 36 (payment providers):** still true that providers only receive payments **in India**; outside
  India the Merchant of Record also sells and invoices. The customer now chooses the provider (was: the operator's
  routing rules decide).
- **Decision 34 (provisional rupee prices):** the prices become a price list per currency in the console.
- **ED-85 routing rules:** become the availability list (2.3).
