# Subprocessors and other external services

> **DRAFT FOR THE LAWYER. Not legal advice.** Facts as of 2026-12-16 (version 0.8.4), updated 2026-12-29 (the email
> sending service, Brevo, chosen and in use; the published Privacy policy names it). "Chosen" means the founder
> decided it; "proposed" means it is a candidate only; "built" means the code supports it. Nothing is in production
> yet. DPA links are given only where we are confident of the address; everything else says **to confirm** and must be
> checked on the provider's own website before publication.

Related: [data-inventory.md](data-inventory.md) (what data exists), [lawyer-brief.md](lawyer-brief.md).

## 1. Subprocessors (they handle customer organisations' personal data for us)

| Service | Status | What data it gets | Purpose | Location / region | Its DPA |
| ------- | ------ | ----------------- | ------- | ----------------- | ------- |
| **Server provider (VPS) running Coolify** | **Proposed** (examples in FOUNDER-TODO: Hostinger or DigitalOcean); the India location is chosen | Everything: the database (PostgreSQL runs on this server), the application, ClamAV, request logs | Hosting | India (a data centre in India, provider to choose) | To confirm per provider (DigitalOcean publishes a DPA; Hostinger to confirm) |
| **Cloudflare R2** (Cloudflare, Inc.) | **Chosen** (founder 2026-12-10, plan decision 35); built (S3-compatible storage port) | Files and photos, label PDFs, list exports, full data exports, invoice PDFs; **encrypted database backups** (planned, a separate folder of the same bucket, encrypted before upload with our key, 35-day expiry) | Object storage, backups | Cannot be pinned to India; R2 offers jurisdictions for the EU and FedRAMP only and a "location hint" (for example Asia-Pacific) at bucket creation (to confirm at set-up) | https://www.cloudflare.com/cloudflare-customer-dpa/ |
| **Amazon S3** (Amazon Web Services; the contracting entity depends on the account, to confirm) | Built (released in 0.8.9; ED-102); **optional**, used only if the operator switches to it instead of Cloudflare R2. **Add it to the published list and give customers notice before the switch** | Files and photos, label PDFs, list exports, full data exports, invoice PDFs. The database backups stay at Cloudflare R2, so both are then subprocessors | Object storage | The region chosen for the bucket: Mumbai (ap-south-1) is possible | AWS: covered by the AWS service terms, see https://aws.amazon.com/compliance/gdpr-center/ |
| **Email sending service: Brevo** (Sendinblue SAS, France) | **Chosen and in use** since 2026-12-29 (SMTP relay `smtp-relay.brevo.com`; the code speaks plain SMTP, `SMTP_URL`, so the provider can change) | Recipient email and name, email content (invitations, reset links, notifications with asset and person names, digests, support confirmations, billing emails and invoice PDFs, and the hand-over confirmation mail: asset tag and name, the name of who handed it over, a one-time link; it also goes to people without a login, students included) | Transactional email | European Union (Brevo is a French company; processing in the EU) | Brevo's DPA (part of its terms; link to confirm on brevo.com) |
| **Support mailbox / help desk** | **Proposed**: a shared mailbox first, a help desk (Zoho Desk or Freshdesk) later (FOUNDER-TODO) | Contact support messages (name, email, organisation, roles, plan, app version, user agent, message text) and replies | Support | Depends on the provider (to confirm) | To confirm |
| **Expo push notification service** (650 Industries, Inc., "Expo"), which hands each message to **Apple Push Notification service** (iOS) or **Firebase Cloud Messaging** (Google, Android) | **Built, off** (`PUSH_ENABLED`, Cloud only; M6-MOBL-03, ED-95); needs the Expo account (FOUNDER-TODO) | Per message: the phone's Expo push token (a random identifier of the app install), a generic title in the user's language (for example "An asset was checked out to you"), the fixed text "Open Axemtra to see it." and ids only (`notification_id`, the notification type, `entity_type`, `entity_id`). **No names, emails, asset tags or other record data.** Only for users who turned "Notifications on this phone" on. Expo keeps a delivery receipt per message for about a day | Sending notifications to phones | Expo: United States; Apple and Google: their global infrastructure | Expo: https://expo.dev/privacy and its DPA on request (to confirm); Apple and Google: their developer terms (the lawyer to confirm whether they are our subprocessors or Expo's) |
| **Grafana Cloud** (Grafana Labs) | **Chosen** for metrics and logs on the free plan (plan decision 35); **not wired yet** (the API exposes Prometheus metrics and optional OpenTelemetry traces) | Metrics (counts, timings, no personal data); **logs if shipped: client IP addresses, user agents, URLs, user and organisation ids** (secrets redacted) | Operations | Region chosen at sign-up (to confirm which regions are offered) | To confirm |

## 2. Independent parties in the payment flow (likely not our subprocessors; the lawyer to confirm the role)

| Service | Status | What data it gets | Purpose | Location | Notes |
| ------- | ------ | ----------------- | ------- | -------- | ----- |
| **Razorpay** | **Chosen** (decision 33); built | Payer name, email, mobile number, amount, our references; the card or UPI details directly in Razorpay's checkout (never through us). Razorpay tells us the card network, last 4 digits and whether the card is international | Payments in India (INR), recurring mandates | India | Regulated payment aggregator; its own privacy policy and terms (links to confirm) |
| **Cashfree Payments** | Built (0.7.1); **optional**, used only if the operator enables it | As Razorpay (Cashfree also reports the card's country) | Payments in India | India | To confirm |
| **PayU India** | Built (0.7.1); **optional** | Payer first name, email, amount; the payer completes payment on PayU's hosted page | Payments in India | India | To confirm |
| **Paddle** (contracting entity to confirm, likely Paddle.com Market Ltd) | Built (0.8.4, ED-89) **without an account**; the founder opens it once the website is live | Payer email (pre-filled), amount, our references; Paddle's checkout collects name, country, postcode and payment details itself | **Merchant of Record** outside India: Paddle sells the subscription to the customer, collects and files local VAT or sales tax, invoices, renews | Outside India (UK-based company; processing location to confirm) | As Merchant of Record, Paddle is the seller to the customer; its buyer terms and privacy notice apply to the buyer (to confirm). Paddle requires a public website with prices, terms, privacy policy and **refund policy** before approval |
| **Stripe** (contracting entity depends on the account: Stripe India by invitation, or Stripe Payments Europe / Stripe, Inc. for an entity abroad; to confirm) | Built (0.8.7, ED-99) **without an account**; **optional**, for customers **outside India** only | Payer email (pre-filled), amount, currency, our references (metadata); Stripe Checkout collects the billing address and card details itself; Stripe keeps the customer, the subscription and Stripe Tax's calculation | Payments and recurring billing outside India; **we remain the seller** (our invoices); optional tax calculation (Stripe Tax) | Stripe's processing locations (US and others; to confirm for the account's entity) | Stripe is a payment processor, not a Merchant of Record here; its Services Agreement and DPA apply (the lawyer to confirm whether it is our subprocessor for the customer data it receives). Stripe's own invoice and receipt emails are switched off (ED-99) |

## 2a. Identity providers the person chooses (likely not our subprocessors; the lawyer to confirm the role)

Since 0.8.7 (ED-98), each **off** until the founder registers our app with it. A person uses one only if
they press **Sign in with Google** or **Sign in with Microsoft**; the person signs in at the provider, under the
provider's own terms, and the provider tells us who they are.

| Service | Status | What data flows | Purpose | Location | Notes |
| ------- | ------ | --------------- | ------- | -------- | ----- |
| **Google** (Google LLC; Google Ireland Limited for users in the EEA) | Built (0.8.7), off until registered | **We send** only our client id, the return address and random values for the sign-in. **We receive** an ID token: Google's account id (`sub`), email, whether it is verified, name. We keep the account id, the email at link time and how the link was made; no Google token | Sign-in and sign-up | Google's global infrastructure | The person's own Google account; Google's privacy policy applies to it. To confirm: whether a DPA is needed at all |
| **Microsoft** (Microsoft Corporation; Microsoft Ireland Operations Limited in the EEA) | Built (0.8.7), off until registered | As Google: our client id and random values out; an ID token in (directory id `tid`, object id `oid`, email, the `xms_edov` flag, name). We keep `tid:oid`, the email at link time and how the link was made; no Microsoft token | Sign-in and sign-up | Microsoft's global infrastructure | Work and school accounts belong to the person's organisation's Microsoft directory; personal accounts to the person. To confirm as for Google |

## 3. Monitoring of our public endpoints (no customer data)

| Service | Status | What data it gets | Purpose | Location |
| ------- | ------ | ----------------- | ------- | -------- |
| **Better Stack** | **Chosen** (plan decision 35, free plan); not set up | Our public URLs and their answers (health check); the founder's phone number or email for alerts; a public status page with incident texts we write | Uptime checks, status page, alerts | Outside India (to confirm) |
| **GlitchTip** | **Chosen**, **self-hosted on our own Coolify server** (plan decision 35); **not integrated in the code yet** | Error reports (stack traces, request URL, user id if attached) | Error tracking | Our server in India: not a third party |

## 4. Services that receive no personal data from us

| Service | Why it appears | Data |
| ------- | -------------- | ---- |
| **DB-IP Lite** (db-ip.com) | We download its free IP-to-country file monthly and look addresses up **offline** | None sent. Licence CC BY 4.0 requires the attribution "IP Geolocation by DB-IP" with a link to https://db-ip.com on our legal pages |
| **Have I Been Pwned** (Pwned Passwords range API) | Optional breached-password check, **off by default** | If switched on: the first 5 characters of a password's SHA-1 hash, never the password or email |
| **Apple App Store, Google Play** | Distribute the phone app | The app sends them nothing; the stores' own terms apply to the store accounts of users |
| **Expo / EAS** | Builds the phone app; over-the-air updates not configured (F-08) | None from users today; if over-the-air updates are switched on later, the phone fetches updates from Expo's servers (re-check then) |
| **GitHub** | Source code and CI | Code and test data only, never production data |

## 5. Transfers the customer directs (not subprocessors)

- **Webhooks**: the organisation's Administrators choose the URLs and events; we send the event data there.
- **API keys**: the organisation's own systems read and write its data.
- **Snipe-IT importer**: a one-off connection to the organisation's own Snipe-IT server.
- **Slack and Microsoft Teams alerts** (ED-108; unreleased, in 0.8.13): see below.

**Slack and Microsoft are not our subprocessors for these alerts.** They are the customer's own services. An
Administrator of the organisation pastes the link of their own channel and chooses the alerts; Slack (Slack
Technologies, a Salesforce company) or Microsoft then receives what that channel receives, at the customer's request and
under the customer's own agreement with them: a short line with an asset tag, a stock item or licence name or a webhook
host, and a link into Axemtra. No person's name is sent, other than any a customer typed into an item or licence name.
Nothing goes to either company unless the customer adds a channel. (The lawyer to confirm this view.)

## 6. Engineering and AI assistance

Engineering is done by the founder with Claude (Anthropic's AI) working on the source code repository. The repository
holds no production data, and no access to production systems is configured for it. If production data (logs,
database, support emails) were ever shared with an AI service, that service would become a subprocessor and must be
added here first (open question for the founder and the lawyer, [lawyer-brief.md](lawyer-brief.md)).

## 7. Keeping this list current

- Update this file and the published list **before** a new service receives personal data (a new provider enabled in
  the operator console, the email provider chosen, logs shipped to Grafana Cloud, a help desk adopted).
- The DPA promises customers notice of new subprocessors (the period is for the lawyer); the founder sends that notice
  by email to Administrators.
