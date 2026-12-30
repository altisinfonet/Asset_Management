# Personal data inventory

> **DRAFT FOR THE LAWYER. Not legal advice.** A factual record of what personal data the product collects or creates,
> checked against the code of version 0.8.4 (commit `a35c96ff`, 2026-12-16), updated for the privacy fixes of 0.8.5
> (unreleased; ED-93, AUDIT B.121: retention periods, Terms acceptance, erasure from the web app, the New sign-in
> email). **Every retention period marked "proposal" is to confirm with the lawyer**; each is set by an environment
> variable (section 4.1). Roles ("processor", "controller",
> "Data Fiduciary") are our working assumption for the lawyer to confirm. Where the code and an existing draft disagree,
> see [lawyer-brief.md](lawyer-brief.md) section 6.

Related: [subprocessors.md](subprocessors.md) (who else receives data), [security-page-draft.md](security-page-draft.md),
[incident-response.md](incident-response.md), [support-process.md](support-process.md).

## 1. How to read this

- **Organisation** = a customer (school, nonprofit, company). Each has its own isolated data ("tenant").
- **Processor data** = data an organisation puts in or creates in the product about its own people. We hold it for the
  organisation and on its instructions. Working assumption: the organisation is the controller (DPDP: Data
  Fiduciary), we are its processor (DPDP: Data Processor).
- **Controller data** = data we decide about for our own purposes: sign-up, billing, our staff accounts, security logs
  that protect the whole service, the website. Working assumption: we are the controller (Data Fiduciary).
- Some data is **both**: for example a login's sign-in records serve the organisation (it sees its people's sessions)
  and us (protecting the service). The lawyer decides how to describe that.
- **Where stored** uses the planned production set-up (plan decision 35, amended 2026-12-10): one server in India
  run with Coolify, PostgreSQL **on that server**, files and photos in **Cloudflare R2**, database backups in
  another folder of the same R2 bucket. The email provider is Brevo (EU, France; chosen and in use since 2026-12-29); the server
  provider is still to choose ([subprocessors.md](subprocessors.md)).
- Table and column names are given so an engineer can verify; the lawyer can skip them.

## 2. Summary table

| # | Category | People concerned | Our role (to confirm) | Stored where | Leaves India? |
| - | -------- | ---------------- | --------------------- | ------------ | ------------- |
| A | People records of an organisation | Staff, students, contractors, visitors who hold devices | Processor | Database (India) | Only in backups (R2) and emails |
| B | Logins of an organisation's users | People who sign in to the web or phone app | Processor (account data); controller for security logs | Database (India) | Backups, emails |
| C | Custody, history, stocktakes, repairs, loans, licence seats | Same as A | Processor | Database (India) | Backups |
| D | Photos and files | Anyone shown in a photo; uploaders | Processor | Cloudflare R2 | **Yes**: R2 cannot be pinned to India |
| E | Audit log | Users who make changes; people changed | Processor | Database (India) | Backups |
| F | Notifications, emails and phone notifications | Users | Processor | Database; email provider (Brevo); Expo push service (ids and generic text only) | Emails: **yes** (Brevo, EU, France); phone notifications: **yes** (Expo, US; Apple, Google) |
| G | Contact support messages | Users who write to us | Controller (support) and processor (stored in the organisation) | Database; support mailbox | Depends on mailbox provider |
| H | Support access sessions | Our support staff; the granting Administrator | Both | Database (India) | Backups |
| I | Data exports and list exports | Everything the export contains | Processor | Cloudflare R2 | **Yes** |
| J | Webhook deliveries and API keys | Whatever the organisation sends | Processor | Database; the organisation's own endpoints | To wherever the organisation points them |
| J2 | Slack and Microsoft Teams channels | No person by design | Processor | Database; the organisation's own Slack or Teams channel | To Slack or Microsoft, where the organisation points it |
| K | Sign-up | The person who signs up | Controller | Database (India) | Backups, emails |
| L | Billing and payments | Payer, billing contact | Controller | Database; payment provider | Paddle or Stripe (outside India); Indian providers in India |
| M | Security logs and request logs | Anyone who calls the service, incl. failed sign-ins | Controller | Database; server logs; log service (planned) | Depends on log service |
| N | Our staff (operator console) | Our own people | Controller (employer) | Database (India) | Backups |
| O | Website and docs visitors | Anyone | Controller | Visitor's own browser only | No (nothing collected) |
| P | Phone app | App users | Processor (as B to F) | Phone; then as above | As above |

## 3. Category details

### A. People records of an organisation (`app.person`)

| Item | Detail |
| ---- | ------ |
| Fields | Display name, first name, last name, email, phone, employee or student number (`employee_ref`), department (text and link), job title, location, kind (`employee`, `student`, `contractor`, `external`), status, free-text notes, link to a login (if any), who created and changed it and when |
| Source | Typed by the organisation's staff, imported from a spreadsheet (CSV/XLSX, including Google Admin and Snipe-IT exports), created through the organisation's API keys, or created with a login (invitation, sign-up) |
| Purpose | Record who holds which device; loans; reports |
| Children | Schools can record students (kind `student`). Students do not sign in unless the school invites them. The product has no age field and no parental-consent feature |
| Who can see | The organisation's users according to their role (Administrator, Asset manager, Technician, Auditor, Viewer; a role may be limited to a location subtree); our support staff only during a support session the organisation granted (H); nobody at our company otherwise (the operator console has no access to organisation data, ED-58) |
| Retention | As long as the organisation keeps it. "Delete" in the app **archives** the record (soft delete, the data stays). Full erasure: (1) the person deletes their own account (B, only if they have a login), (2) since 0.8.5 an **Administrator erases a person without a login** from the person page (Erase; section 4.2), or (3) we run `person:erase` on request. Everything goes when the organisation is purged (section 4.3) |

### B. Logins (accounts) of an organisation's users

| Item | Detail |
| ---- | ------ |
| Fields | `app.user_account`: email, display name, status, language, locale, time zone, two-step flag, last sign-in time, when the Terms of Service and Privacy policy were accepted at sign-up and their version (0.8.5; empty for invited people and accounts from before). Sign-in tables (schema `identity`, readable only by the separate sign-in database role): password as an Argon2id hash (`credential`), the authenticator (TOTP) secret **encrypted** (`mfa_factor`), recovery codes as SHA-256 hashes, sessions (`session`: start, last seen, expiry, **IP address, user agent**, sign-in method; for phones a random device id the app makes, the phone's name or model and its platform; since 0.8.5 a **device key**: the SHA-256 hash of the browser's device cookie or of the phone's device id, and when a New sign-in email was sent), phone tokens (hashes only), reset, invitation and confirmation links (hashes only), role assignments |
| Source | Invitation by an Administrator, or self-service sign-up (K); the person sets the password; the browser or phone sends IP and user agent |
| Linked Google / Microsoft accounts (since 0.8.7; ED-98) | `identity.external_identity`: the provider (`google` or `microsoft`), the provider's account id (Google `sub`; Microsoft directory id and object id, `tid:oid`), the email the provider gave when the link was made, how it was linked (`account`, `verified_email`, `signup`) and when. Made only when the person signs in with the provider (a verified email of their login), links it in Account > Security, or signs up with it. **No provider token or password is stored.** Deleted on unlink, when an Administrator changes the login's email, and by account deletion, person erasure and the organisation's purge (as the login). The ID token's name is used only to pre-fill the sign-up form |
| Purpose | Sign-in, access control, showing the person their own sessions, security; the **New sign-in email** (0.8.5): a sign-in from a device whose key no sign-in of the login had in the last 90 days is mailed to the person (time, device name or browser and system, a link to secure the account; no IP address or place). Not for the first sign-in of an account or support sessions; at most 3 an hour (`NEW_LOGIN_KNOWN_DEVICE_DAYS`, `NEW_LOGIN_MAILS_PER_HOUR`, 0 = off) |
| Who can see | The person (own sessions on the Security page); Administrators (users list, roles, sessions); not support sessions (passwords, two-step, sign-ins are on the support deny-list) |
| Retention | Session cookie: 30 minutes idle, 12 hours at most (`SESSION_IDLE_MINUTES`, `SESSION_ABSOLUTE_HOURS`). Phone: access token 15 minutes, sign-in ends after 30 days unused or 90 days at most (`MOBILE_*`). Invitation link 7 days, password-reset link 60 minutes. Since 0.8.5 the session rows (with IP, user agent and device key) are **deleted 90 days after the session ended** (signed out, revoked or expired; proposal, `RETENTION_SESSION_DAYS`) by the daily retention job; also with erasure (section 4.2) and the organisation purge. Finding F-1 fixed |
| Erasure | "Delete my account" (web: Account > Security; phone: Me > Delete my account; or an Administrator's Delete account): switched off and signed out everywhere at once, API keys stop; erased **7 days** later by the hourly `account.deletion-erase` job (so 7 days plus up to about an hour). The person can cancel from the email until then. The only Administrator of an organisation is refused. One login = one organisation; logins of the same email in other organisations can be included, each confirmed by an emailed link |

### C. Custody, history and operations records

Tables: `assignment` (check-out/check-in, with notes, condition and photos), `transfer`, `asset_history` (every change
of an asset), loaner pools and loans, `stocktake` / `stocktake_item` (who counted what), `maintenance_record` (repairs),
`stock_movement` (consumables issued to a person), `license_seat` (software licence assigned to a person).

| Item | Detail |
| ---- | ------ |
| Fields | Ids of the person and the user who acted, dates, places, free-text notes, condition |
| Purpose | The organisation's record of who had what, when and where |
| Retention | Kept while the organisation keeps the asset. `asset_history` monthly partitions are dropped after **84 months** (`ASSET_HISTORY_RETENTION_MONTHS`, service-wide). After erasure of a person these rows stay but point at "Erased person"; **free-text notes are not scrubbed** |

**Receiver's confirmation of a hand-over (ED-109; released in 0.8.13).** Off unless an organisation asks.

| Item | Detail |
| ---- | ------ |
| Personal data | On the hand-over (`app.assignment`): the **name the receiver typed** (confirming on the staff member's screen) and **their words** when they report "This isn't right" (up to 500 characters); also when and how they answered (e-mailed link, or on screen; web or phone), which staff account held the screen, when a link was last mailed, and who marked a report as sorted. Children: students with an e-mail address get the link like anybody else |
| Source | The receiver, on the public page of the link (no login, no name asked) or on the staff member's screen |
| Purpose | Proof that the receiver got the asset, or that they disputed it |
| Who can see | Roles that can read assets; the report's words also go in the notification and e-mail to the user who checked the asset out and to the Administrators. The public page shows no receiver name or address: only the organisation, the asset, who handed it over and when |
| Retention | Kept with the hand-over, as custody (above). A report's words stay after a later confirmation. Included in the full data export (`assignments`). **Cleared by the erasure of the person** (typed name and words; links deleted). The copies of the words in notifications follow F (12 months) and the sent e-mail is outside the product. History, audit log and outbox hold the way of answering, not the name or the words; the stored answer to a repeated request (24 hours) does |
| The link (`identity.receipt_token`) | Only the SHA-256 **hash** of the token, the organisation, the hand-over, expiry, when and how it was used. Unused links of a hand-over are deleted when it is answered or sorted, or a newer link is sent. The daily retention job deletes rows **30 days after expiry** (storing a later link does the same); they also go with the hand-over, the person's erasure and the organisation purge. Failed lookups go to the security log (M) with the IP address |

### D. Photos and files (`app.attachment`, object storage)

| Item | Detail |
| ---- | ------ |
| What | Photos taken at check-out, check-in, repair or when adding an asset; asset and model pictures; documents attached to records; files attached to a person record; import spreadsheets; label PDFs |
| Processing | Every upload is scanned by ClamAV (running on our server) before anyone can download it (`SCAN_REQUIRED` defaults to on); infected files are blocked. Photos are re-encoded **without EXIF/GPS** by default (organisation setting `strip_exif_original`, on by default); the phone app also takes and re-encodes photos without EXIF before upload |
| Stored where | Cloudflare R2 bucket for files (planned); download links are signed and short-lived (120 seconds; upload links 600 seconds) |
| Retention | Until deleted in the app (then the stored object is removed by the `attachment.purge` job) or the organisation is purged. Erasure of a person deletes **files attached to that person's record** only; custody photos of assets stay. Storage per plan: Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement; over the limit, new uploads are refused. The **12-month over-storage clean-up** (ED-94, M6-TOPS-05; **built in 0.8.5 but switched off**, `STORAGE_CLEANUP_ENABLED=false`, until the Terms of Service state it; **to confirm with the lawyer**): after 12 months continuously over the limit, warnings 30 and 7 days before and a full data export first, the oldest files are removed down to the limit (the stored object only; the record with its file name and size stays, marked removed; never files of open repairs, unfinished stocktakes or imports, signatures of open check-outs, files uploaded in the last 30 days, nor anything of an Enterprise or invoiced plan, a cancelled organisation or one on legal hold). Section 4.1 |

### E. Audit log (`app.audit_log`)

| Item | Detail |
| ---- | ------ |
| Fields | Time, actor (user id, API key, support session, system), action, record type and id, **before/after values of the change** (`diff`, which includes personal fields when a person was changed), **IP address, user agent**, request id |
| Purpose | Accountability for the organisation; security investigation |
| Who can see | Administrators and roles with `audit:read` in the organisation (Settings > Audit log, with CSV export); never a support session |
| Retention | The organisation chooses 1, 3, 6, 12, 24 or 36 months, never more than its plan: **Free 1 month, Starter 12, Pro 36, Enterprise 36 or as agreed**. A move to a smaller plan applies after a 30-day notice to Administrators. Service-wide ceiling `AUDIT_LOG_RETENTION_MONTHS` (default 36; whole months dropped daily by the scheduler). **Erasure does not rewrite old audit rows**: the before/after text, IP and user agent stay until the month is dropped (ED-62; open question in STATUS "scrub them instead?") |

### F. Notifications and emails

| Item | Detail |
| ---- | ------ |
| What | In-app notifications, notification preferences, digest emails; transactional emails: invitation, password reset, two-step enabled, new sign-in, account deletion, support confirmations, billing emails (receipts, renewals, failed payment, invoices) |
| Stored | `app.notification` and `notification_delivery`; outgoing mail is queued in `app.mail_outbox` **encrypted** (recipient and content), and the content is cleared once sent (the row keeps template name, language, status) |
| Retention | Notifications (read or not) and their delivery records: **12 months** (proposal, `RETENTION_NOTIFICATION_MONTHS`, daily retention job, 0.8.5); preferences: no expiry; both deleted at erasure and purge. Mail content: cleared on sending; the email provider keeps its own logs (see [subprocessors.md](subprocessors.md)) |
| Marketing | The code sends **no marketing email**; there is no newsletter or consent flag |
| Phone notifications (M6-MOBL-03, ED-95; Cloud only, off unless `PUSH_ENABLED`) | Only for a user who turned **Notifications on this phone** on in the app (off by default; the phone's permission is asked then). `app.push_device`: the Expo push token of one phone sign-in (**encrypted** with the server's key, plus its SHA-256 hash for uniqueness), the platform, the sign-in's id and end; `app.push_message`: a waiting or sent push (notification id, user id, status, attempts, error code); `app.push_ticket`: Expo's ticket id per phone for up to a day. The `push` column of `notification_preference` (the user's choice per type). What leaves for Expo: the token, a generic title, a fixed text and ids (see [subprocessors.md](subprocessors.md)) |
| Phone notifications: retention | A token is deleted with its sign-in (sign-out, revocation, a new sign-in on the same phone, the sign-in's end, account deletion), when the user turns the setting off, and when Expo reports the app uninstalled (`DeviceNotRegistered`). Tickets: 24 hours. Sent and failed pushes: 7 days. All of a person's rows at erasure (4.2) and purge (4.3) |

### G. Contact support messages (`app.support_request`)

| Item | Detail |
| ---- | ------ |
| Fields | Reference (SR-...), category (question, problem, billing, other), message text, app version, user agent, the user, time |
| Flow | Stored in the organisation, then emailed to the support address (`SUPPORT_EMAIL`, a placeholder today) with the organisation's name, the person's name, email and roles, the plan, app version and user agent; no IP address. A confirmation email goes to the person. Limit: 5 messages a person an hour |
| Retention | **24 months after the message last changed** (proposal, `RETENTION_SUPPORT_REQUEST_MONTHS`, daily retention job, 0.8.5), with the operator console's copy. At erasure the text becomes "[Message erased]" and the user agent is removed (reference, category, version, time stay); the operator console's copy (`identity.support_request_lookup`) is deleted. **The copy in the support mailbox is not touched by the product**; it must be handled by our mailbox procedure ([support-process.md](support-process.md)) |

### H. Support access sessions (ED-82)

| Item | Detail |
| ---- | ------ |
| What | An Administrator grants access for 1 hour, 24 hours (default) or 7 days, read-only by default or "allow changes", with an optional note. One of our staff starts a session with their authenticator code and a typed reason; a session lasts at most 1 hour and never beyond the grant |
| Stored | Grant (`support_grant`: level, duration, note, who granted, times), session (`support_session`: our staff member's **name**, reason, times), every request of the session in the organisation's audit log and in our operator audit |
| Who can see | The organisation's Administrators (Settings > Support access, the activity of each session); Administrators get an email and notification when a session starts (our staff member's name, the reason, the end time) |
| Limits | Never: passwords, two-step, sign-ins, API keys, webhooks, Slack and Teams channels, connections, notification rules, plan and billing, organisation settings, exports and the data export, the audit log screen, licence keys, users and roles |

### I. Exports

- **List exports** (CSV of a list): file deleted **24 hours** after it is made (`EXPORT_TTL_HOURS`).
- **Full data export** (Settings > Data export, Administrators only, never by API key or support): one zip of every
  table (CSV and JSON) and the original files; download link per request (audited); deleted **7 days** after it is
  made (`DATA_EXPORT_RETENTION_DAYS`). Erasing a person deletes **all** existing full exports of that organisation.
- Both are stored in R2.

### J. Webhooks, API keys, integrations

- **Webhooks**: the organisation chooses the receiving URLs and events; we send event payloads (which can contain
  personal data) to them. Delivery log kept **3 months** (`WEBHOOK_DELIVERY_RETENTION_MONTHS`). These are transfers
  the organisation directs, not our subprocessors.
- **API keys**: stored as hashes; a person's keys are deleted at erasure.
- **Snipe-IT importer**: a one-off connection to the organisation's own Snipe-IT; its token is stored encrypted and
  the staging rows are cleared (import rows after **30 days**, `IMPORT_ROW_RETENTION_DAYS`).

### J2. Slack and Microsoft Teams channels (ED-108; released in 0.8.13)

| Item | Detail |
| ---- | ------ |
| Channel (`app.notification_channel`) | A name, the app, the webhook link (**encrypted**; a secret), its last 4 characters, the chosen alerts, status and last error, the ids of the user who added or changed it. Kept until deleted |
| Waiting alerts (`app.notification_channel_item`) | Alert type, the few values a message shows, a link into the app. Removed **30 days** after they went into a summary; dropped at once if the channel is paused for failures or deleted |
| Posts (`app.notification_channel_post`) | The message as sent, status, attempts, answer code. Removed after **30 days** (the post of an overdue loan stays while the loan is out) |
| Personal data | **None by design**: no person's name, file name or asset name. A name the organisation typed for a stock item, model or licence is shown as entered, and could name somebody |
| Who receives it | Everybody in the channel, in the organisation's own Slack or Teams. Administrators choose the channel |
| Not included | The data export does not hold these tables |

### K. Sign-up (`identity.signup_request`, `identity.signup_funnel`)

| Item | Detail |
| ---- | ------ |
| Fields | Name, email, organisation name, password (Argon2id hash only), link hash, chosen plan, **IP address, user agent**, number of emails sent, times; since 0.8.5 when the Terms of Service and Privacy policy were accepted (a required checkbox) and their version (`LEGAL_TERMS_VERSION`, a date), copied to the login when the organisation is created or an invitation joined |
| Purpose | Verify the email before an organisation is created; abuse limits (5 sign-ups an email a day, 20 an address a day; 3 organisations an email a day, 5 an address a day); one Free organisation per mailbox |
| Retention | Link valid 48 hours; an unfinished sign-up can be finished within 7 days. Since 0.8.5 the daily retention job clears the password and link hashes of a sign-up one day after it expired and deletes the row **30 days** after it ended (proposal, `RETENTION_SIGNUP_DAYS`; finding F-2 fixed). A completed sign-up stays until 30 days after completion; the organisation's sign-up email is also kept in `identity.tenant_plan.signup_email` for the one-Free-organisation rule; erasure of that person clears it (finding F-3 fixed) |
| With Google or Microsoft (since 0.8.7) | `federated_provider` and `federated_subject` on the sign-up (the provider's account id, as above); the email is the provider's verified one, so no link is mailed. Cleared when the sign-up is finished; otherwise deleted with the row 30 days after it ended |
| Funnel | `signup_funnel` events (`signup_started`, `email_verified`, `organisation_created`, `checkout_completed`) hold ids only, **no email and no IP** |

### L. Billing and payments (controller)

| Item | Detail |
| ---- | ------ |
| Billing details (`identity.billing_profile`) | Legal name, address, city, postal code, region or state, country, GSTIN or other tax id, invoice email, mobile number. Typed by an Administrator |
| Subscription (`plan_subscription`) | Payer name, email, mobile number (needed by the Indian providers for card and UPI mandates), plan, period, status |
| Saved payment method (`payment_mandate`) | The provider's customer and token ids, the method (card, UPI, e-mandate), a label such as "Visa ending 1234" (**card network and last 4 digits**) or "UPI AutoPay", whether the card was issued outside India. **No full card number, expiry or CVV** ever reaches us: the provider's checkout collects them |
| Payments (`billing_payment`) | Amounts, currency, provider ids, status, refunds. **Location evidence** (0.8.3, ED-88 amendment): the billing country, the **country** of the client IP address (looked up offline in DB-IP's file; the IP address itself is not stored with the payment), the card's issuing country as the provider reports it, the decision (India / abroad), whether the evidence disagreed. For Paddle payments: Paddle's invoice number, total with tax and the country Paddle collected. For Stripe payments (0.8.7): Stripe's ids (session, invoice, subscription), the total Stripe charged, the country of the billing address Stripe Checkout collected, and on our invoice the tax Stripe Tax added (its amount and label) |
| Invoices (`billing_invoice`) | Our GST tax invoices and credit notes with a copy of the customer details and the location evidence |
| Webhook records (`payment_event`) | Event ids and outcome only, **no payload stored**; kept 8 years like the payments (they stop a replayed event from being processed twice) |
| Sent to providers | India (Razorpay, Cashfree, PayU): payer name, email, mobile number, amount, our references. Paddle (outside India): email (pre-filled), amount, our references; Paddle's own checkout collects name, country, postcode and card data directly. Stripe (outside India, 0.8.7): email (pre-filled), amount, currency, our references; Stripe Checkout collects the billing address and card data directly |
| Retention | **8 years** (founder decision 2026-12-30, ED-112, AUDIT B.163; the Privacy policy's "8 years, as Indian tax and company law requires"): invoices, credit notes, payments, refunds, the subscriptions they belong to, the webhook event ids and the billing records of the operator audit are kept until **8 whole financial years (April to March) after the year of the payment's last record** (its last refund, credit note or invoice), so always at least 8 years, at most 9, then deleted together, with the invoice PDFs, by the daily retention job (`purgeExpiredBillingRecords`). That meets GST (accounts and invoices 72 months from the due date of the year's annual return, Section 36 CGST Act, Rule 56) and the Companies Act (books of account for the 8 financial years before the current one, Section 128(5)). **At the organisation purge** the billing details (`billing_profile`), the saved payment methods (`payment_mandate`) and the price notices are deleted; the subscriptions, payments, refunds and event ids **stay, without the payer's personal data**: the payer's name, email and mobile number on the subscription are cleared, the creator's address in `created_by` is replaced by `administrator` / `in_app`, the operator's refund note is cleared; what stays is the plan, price, currency, period and status, the amounts with the tax split, the dates, the provider and its payment, order and refund ids, the location evidence (countries only), the refund reason and the links to the invoices and credit notes. The invoices and credit notes keep their own copy of the customer details as issued (legal name, address, GSTIN or tax id, invoice email), which the law requires. A live organisation's subscriptions stay while it exists; their payments and invoices follow the same 8 years |
| Who can see | The organisation's Administrators (Plan and billing, invoices); our operators (operator console: Payments, refunds, location mismatches) |

### M. Security logs and request logs

| Item | Detail |
| ---- | ------ |
| `identity.security_event` | Failed sign-ins, lockouts, two-step events, invalid credentials (aggregated per address and minute): event type, organisation, subject (an email address or a user id), **IP address, user agent**, request id, details. **12 months** (proposal, `RETENTION_SECURITY_EVENT_MONTHS`, daily retention job, 0.8.5); also deleted at erasure (rows naming the person in that organisation, and rows naming the address without an organisation when no login still uses it) and with the organisation purge |
| `identity.auth_throttle` | Sign-in counters keyed by a hash of the email and/or the IP; deleted after 3 days |
| Server request logs | JSON lines to standard output (pino): time, method, URL (secrets in the path masked), status, **client IP address and headers including the user agent** (authorisation, cookies and signatures redacted), request id, organisation id, user id. The application keeps **no request log of its own**. **The Cloud set-up must keep them at most 30 days** (proposal; CERT-In's 180-day rule is a question for the lawyer): Docker's `json-file` driver with `max-size`/`max-file` rotation on the server, the reverse proxy's access log rotated the same way, and a 30-day retention on the log service if one is used ([runbook](../engineering/runbooks/request-log-retention.md)). Finding F-9 |
| Metrics and traces | Counts and timings; optional OpenTelemetry traces carry ids, no names or emails |
| Usage per organisation (`identity.tenant_usage_hourly`, `tenant_usage_daily`, `tenant_usage_summary`; since 0.8.5, ED-96) | Not personal data: per organisation id and UTC hour or day, counts of requests by route pattern (`GET /v1/assets/:id`, never the URL or query) and status class, durations, background jobs per queue. No IP address, user, email or user agent. Hours kept **30 days**, days **13 months** (hourly `usage.rollup`); read by our operators (each opening of an organisation's usage is in the operator audit log); deleted with the organisation (section 4.3) |
| Error tracking | **Not integrated in the code yet.** Planned: GlitchTip, self-hosted on our server (plan decision 35) |

### N. Our staff (operator console)

Operator accounts (`identity.operator_account`: email, name, password hash, TOTP secret encrypted, last sign-in),
operator sessions (IP, user agent; 15 minutes idle, 4 hours at most) and the operator audit (`identity.operator_audit`:
every action with IP and user agent). Since 0.8.5 operator sessions are deleted 90 days after they ended and the
operator audit after **24 months** (proposal, `RETENTION_OPERATOR_AUDIT_MONTHS`), except its records of organisation
purges and person erasures (ids and counts: our proof the deletion happened), which survive an organisation purge and
have no expiry, and of billing (the evidence of refused and refunded payments, kept like the invoices: deleted after 8
financial years with them, ED-112).
Since 0.8.8 (ED-101) the console's Settings (`identity.service_setting`, `identity.service_image`) keep the
operator's email on the last change of each tab and on each uploaded image, and the service's own values: the mail
account (its user name is often an email address; the password encrypted), the support address, our company details and
the Google and Microsoft client keys (secrets encrypted); released in 0.8.9 (ED-102), also the storage account of the
customers' files (secret key encrypted)
and the results of its last test (counts only, no file names). No customer's data. Camera data in an uploaded image is
removed. Kept as long as the service runs; uploaded images are never deleted, because sent mails and issued invoices use
them. A mail account set there may make **another mail provider a processor**: add it to the list of sub-processors.
The same holds for a storage account at another provider (Amazon S3 instead of Cloudflare R2).
The console shows per organisation: name, slug, counts, owner's name and email, country, plan, payments; never the
organisation's records.

### O. Website (`apps/site`) and documentation site (`apps/docs`)

| Item | Detail |
| ---- | ------ |
| Cookies | **None** set by either site |
| Browser storage | Website: `localStorage` `site-theme` (light/dark), `site-currency` (the currency the visitor picked on the pricing page). Docs: `localStorage` `docs-theme` |
| Third parties | None loaded: no analytics, no advertising, no external fonts or scripts (the API reference script is served from the docs site itself) |
| Prices | The pricing pages call our API `GET /v1/public/prices?country=XX`; the country is guessed from the **browser's language setting**, not the IP. The API sees the visitor's IP address in its request logs (M) and counts requests per IP for rate limiting |
| Contact | The contact page shows an email address; there is no form |

### P. Phone app (`apps/mobile`, Expo SDK 58)

| Item | Detail |
| ---- | ------ |
| Permissions requested | **Camera** (iOS text: "Axemtra uses the camera to scan asset labels and to take photos of assets that you attach to a check-out, check-in, repair or new asset."). **Photo library** on iOS ("...Only the photos you choose are uploaded."); on Android the system photo picker is used and `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` and `RECORD_AUDIO` are blocked. **No microphone, no location, no contacts.** **Notifications** (since 0.8.5, Cloud only): asked only when the user turns Me > Notifications on this phone on (off by default; iOS and Android 13+ show the system prompt then); never asked at start |
| Sent to our server | Email and password at sign-in (the password is checked, never stored on the phone); a random device id the app makes, the phone's name or model and its platform; every action with its notes, scans and photos; `X-App-Version` on every request; IP address and user agent as for the web; the Expo push token when the user turned phone notifications on |
| Stored on the phone | In the secure store (Keychain / Keystore, this device only, when unlocked): access and refresh tokens (`at.tokens.v1`), the device id (`at.device-id.v1`), appearance and accent (`at.theme.v1`, `at.accent.v1`), the dismissed update banner (`at.update-dismissed.v1`), a layout-direction flag (`at.direction-reload.v1`), whether phone notifications are on (`at.push.v1`, removed at sign-out). The Expo push token is not stored by the app (the notifications library keeps it); the server stores it encrypted. In the app's private files: the retry queue (`outbox/queue.json`), its photos (`outbox/photos/*.jpg`) and an open stocktake (`outbox/stocktake.json`). Tokens, queue and photos are deleted at sign-out |
| Not present | No analytics, advertising, crash-reporting or tracking SDK; no over-the-air update service configured yet (F-08). Scan timings are kept in memory only and never sent |
| Links | Me > About opens the privacy policy, support page and "Deleting your account" page (addresses in `app.json` `expo.extra.links`, empty until the founder supplies them) |

## 4. Deletion mechanisms (exact behaviour)

### 4.1 Things that expire by themselves

| What | When | Mechanism |
| ---- | ---- | --------- |
| Browser session | 30 min idle / 12 h absolute | checked on every request; the row is deleted 90 days after it ended (below) |
| Phone sign-in | 15 min token, 30 days unused, 90 days absolute | checked on refresh |
| Invitation link / reset link / sign-up link | 7 days / 60 min / 48 h | checked on use |
| Sign-in throttle counters | 3 days | deleted by the throttle service |
| List export file | 24 h | `export.sweep` (hourly) |
| Full data export archive | 7 days | `data_export.sweep` (hourly) |
| Import staging rows | 30 days | importer clean-up |
| Webhook delivery log | 3 months | monthly partitions dropped |
| Audit log | plan maximum (1/12/36 months) or less | daily job, whole months |
| Asset history | 84 months | monthly partitions dropped |
| Receiver's confirmation links (`receipt_token`, hash only) | 30 days after expiry (link valid 14 days) | daily retention job |
| Ended sign-ups | secrets 1 day after expiry; row 30 days after ending (proposal, `RETENTION_SIGNUP_DAYS`) | daily retention job (0.8.5) |
| Ended sessions (browser, phone, operator) | 90 days after they ended (proposal, `RETENTION_SESSION_DAYS`) | daily retention job (0.8.5) |
| Security log (`security_event`) | 12 months (proposal, `RETENTION_SECURITY_EVENT_MONTHS`) | daily retention job (0.8.5) |
| Operator audit | 24 months (proposal, `RETENTION_OPERATOR_AUDIT_MONTHS`); purge and erasure records kept; billing records 8 financial years | daily retention job (0.8.5) |
| Billing records: payments, refunds, invoices and credit notes (with their PDFs), their subscriptions, webhook event ids | 8 whole financial years after the year of the payment's last record (ED-112; section L) | daily retention job (0.8.14) |
| Notifications | 12 months (proposal, `RETENTION_NOTIFICATION_MONTHS`) | daily retention job (0.8.5) |
| Contact support messages | 24 months after the last change (proposal, `RETENTION_SUPPORT_REQUEST_MONTHS`) | daily retention job (0.8.5) |
| Server request logs | 30 days (proposal) | log rotation of the Cloud set-up (not in the application) |
| Deleted files | soon after deletion | `attachment.purge` |
| Oldest files of an organisation over its storage for 12 months (**switched off**, to confirm with the lawyer) | from the removal day: 12 months after going over, at least 30 days after the first warning | `plan.storage-cleanup` (daily, worker; ED-94) |
| A cancelled organisation (**window to confirm with the lawyer**) | 30 days after cancelling by default (30-365, the operator chooses), never less than 7 days after the last notice | `tenant.lifecycle` (daily, scheduler; section 4.3) |
| Outgoing mail content | when sent | cleared in `mail_outbox` |
| Usage counts per organisation (no personal data) | hours 30 days, days 13 months | `usage.rollup` (hourly) |

The daily retention job (the scheduler's partition job and `cli retention:run`, as the retention database role)
deletes in batches of `RETENTION_BATCH_SIZE` (5000) rows, each batch in its own transaction with a row in the operator
audit (`operator.retention.records_purged`: the table, the number, the cutoff; no names). A second run the same day
deletes nothing. Legal holds: the product has none for single records (an organisation's legal hold stops its purge,
section 4.3); the billing records are deleted only after their 8 financial years (section L).

### 4.2 Erasure of one person (`person:erase`, an Administrator's Erase, or 7 days after "Delete my account")

Runs as the separate retention database role, in one transaction, recorded in the operator audit (ids and counts).

- **Deleted:** the person's own attachments and their stored files; every full data export of the organisation; the
  confirmation links of their hand-overs, and the name and words they typed when answering (ED-109); for a
  login: password, two-step factors and codes, sessions and phone tokens, phone push tokens with their waiting and sent pushes, reset/invitation/challenge links, external
  identities, security events of that organisation naming the person, notifications and preferences, saved views, role
  assignments, API keys the person created, invitations, stored idempotency responses, deletion requests, the operator
  console's copies of their support messages; since 0.8.5 the other copies of their address: the organisation's
  sign-up email (`tenant_plan.signup_email`) and the console's owner address are cleared, the organisation's sign-ups of
  that address deleted, and, when no login of any organisation still uses the address, the sign-ups and security
  events that name it without an organisation. An automated test searches every text and JSON column of the database
  for the address after an erasure; the only copies left are the exceptions under "Kept".
- **Anonymised in place:** the person record (name becomes "Erased person"; first and last name, email, phone,
  employee number, department text, job title and notes emptied; inactive, archived) and the login (email becomes
  `erased-<id>@erased.invalid`, name "Erased person", language, time zone and last sign-in cleared, disabled); support
  message texts become "[Message erased]".
- **Kept:** custody, history, stocktakes, repairs, stock movements, the audit log (with its old before/after values,
  IP addresses and user agents), free-text notes on other records, custody photos, the support mailbox copy, the
  billing records (invoices, the payer of a subscription, the invoice address; kept 8 financial years, section L; the
  payer's name, email and mobile number on a subscription are cleared when the organisation is purged).
- **Refused:** the organisation's only active Administrator; while a full data export is running; an organisation
  being purged.
- **Who can start it:** the person (own account, via Delete my account), an Administrator (Delete account of a user
  with a login; since 0.8.5 **Erase** on the page of a person without a login, for example a student: a confirmation
  says what goes and what stays, `POST /v1/people/{id}/erase`, the scheduler erases them within minutes as the
  retention role, recorded in the organisation's audit log and the operator audit), or **our operator through the
  command line** (`person:erase`) for anyone. "Delete" (Archive) of a person still only archives it.

### 4.3 Deleting a whole organisation (cancel, then the automatic purge; or `tenant:purge`)

- **Cancel organisation** (operator console, since 0.8.5, ED-94): the organisation is suspended at once (nobody can
  sign in), its data is kept, and its Administrators are emailed the deletion day (default **30 days** later,
  `ORGANISATION_CANCEL_RETENTION_DAYS`; the operator may choose 30-365) and how to get their data: by writing to
  support, who sends the full data export archive (`tenant:export`). **7 days before** they get a last email. On the
  day the scheduler's daily `tenant.lifecycle` job purges it as below (never before the last email went out; a late
  email moves the day). Until then the operator can **undo** the cancellation. **The 30-day window is to confirm with
  the lawyer** (Terms of Service, privacy notice).
- **Legal hold** (operator console): while set, nothing of the organisation is deleted (no automatic purge, no
  `tenant:purge`, no storage clean-up), whatever its status.
- Manual, by our operator, from the command line (`tenant:purge`); only for an organisation **already suspended** in
  the operator console and not on legal hold; asks to repeat the slug.
- Deletes the organisation's stored files first, then in one transaction every row of every organisation table and its
  sign-in, overview, plan, sign-up, funnel, billing details, saved payment methods, price notices, deletion, support
  and directory rows. Kept: **invoices and credit notes**, and since 0.8.14 (ED-112) the **subscriptions, payments,
  refunds and webhook event ids without the payer's personal data** (section L), for 8 financial years, then deleted
  by the daily retention job; the **operator audit** rows (the
  cancellation with its reason, the last notice, the purge with counts) and a **tombstone**
  (`identity.tenant_tombstone`: the organisation id, SHA-256 hashes of its slug and name, plan, dates, counts; no
  name, no person, no email), kept indefinitely (**to confirm with the lawyer**).
- A paid plan that ends (cancelled or unpaid) does **not** delete anything by itself (only an operator's Cancel
  organisation starts the window above): after the grace (7 days for card plans;
  14 days after an Enterprise contract ends unless agreed) the organisation moves to Free limits with all its data.
- **Backups:** not yet built. Planned: encrypted database backups in R2 kept **35 days**, so deleted data would remain
  in backups for up to 35 days (plan decision 35).
- **After a move of the files to another bucket** (released in 0.8.9; ED-102): the old copies stay **35 days** (a restored
  database may need them), then they are deleted by hand. A file deleted in that time still exists in the old bucket. With
  Amazon S3 and versioning, old versions must expire after 35 days too
  ([move-files.md](../engineering/runbooks/move-files.md)).

### 4.4 Data export and access requests

An Administrator can download everything at any time (4.1, I). For a person's access request, the organisation (or we,
on its instruction) uses the export or the person's pages; there is no self-service "download my data" for an
individual user.

## 5. Browser storage of the web app (`apps/web`)

| Name | Type | Set by | Purpose | Lifetime |
| ---- | ---- | ------ | ------- | -------- |
| `__Host-at_session` | Cookie, HttpOnly, Secure, SameSite=Lax | API | The sign-in session (opaque random token; only its hash is stored) | Until sign-out or 12 h at most |
| `__Host-at_support` | Cookie, HttpOnly, Secure, SameSite=Strict | API | A support session of **our staff** only | At most 1 h |
| `__Host-at_operator` | Cookie, HttpOnly, Secure, SameSite=Strict | API | Our operator console only | 15 min idle / 4 h |
| `__Host-at_device` | Cookie, HttpOnly, Secure, SameSite=Lax | API (0.8.5) | Recognises a browser already used to sign in, only for the New sign-in email (a random value; the database keeps only its hash in the sessions) | 400 days |
| `at-theme` | localStorage | Web | Light/dark | Until changed |
| `assettracker.language` | localStorage | Web | Chosen language | Until changed |
| `at-sidebar`, `at-sidebar-tablet` | localStorage | Web | Sidebar collapsed | Until changed |
| `at-recent-items` | localStorage | Web | Last 5 pages or asset tags used in the command palette (no names) | Until changed |
| `at-asset-list-layout` | localStorage | Web | Columns of the asset list | Until changed |
| `at-asset-views`, `at-asset-views-migrated` | localStorage | Web | Older saved views, moved to the server once | Until changed |
| `at-label-choice` | localStorage | Web | Last label template | Until changed |
| `at-loaner-desk-pool` | localStorage | Web | Last loaner pool at the desk | Until changed |
| `at-organisation-switched` | localStorage | Web | Tells other tabs the organisation changed | Momentary |
| `assettracker.exportValueFormat` | localStorage | Web | Export number format | Until changed |
| `at.apiKeys.showCodes`, `at.webhooks.showCodes` | localStorage | Web | Show technical codes in pickers | Until changed |
| `at-stocktake-plan:<id>` | sessionStorage | Web | A stocktake's plan while the tab is open | Tab |

In development without HTTPS the four cookies are named `at_session`, `at_support`, `at_operator`, `at_device` (production refuses
that mode). The CSRF token is kept in memory, not stored.

**Third-party scripts at checkout only.** When an Administrator opens a payment, the web app loads the chosen
provider's script: Razorpay (`https://checkout.razorpay.com/v1/checkout.js`), Cashfree
(`https://sdk.cashfree.com/js/v3/cashfree.js`) or Paddle (`https://cdn.paddle.com/paddle/v2/paddle.js`, with its
checkout frame from `buy.paddle.com`); PayU is a redirect to PayU's page. These may set their own cookies; which ones
is to be confirmed with each provider (cookie-notice question in [lawyer-brief.md](lawyer-brief.md)).

## 6. Where data goes outside India (planned set-up)

| Flow | Destination | Why |
| ---- | ----------- | --- |
| Files, photos, exports | Cloudflare R2 (no India jurisdiction available; location hint chosen at bucket creation). Released in 0.8.9 (ED-102): the operator can move them to Amazon S3, where the region can be Mumbai | Object storage |
| Database backups (planned) | Cloudflare R2, encrypted before upload with our key | Disaster recovery |
| Emails | The email provider's region (not chosen: SES has a Mumbai region; Postmark and Brevo do not, to confirm) | Delivery |
| Payments outside India | Paddle (Merchant of Record) | Sale and tax abroad |
| Payments outside India (0.8.7) | Stripe (payment processor; we remain the seller) | Payment and recurring billing abroad |
| Phone notifications (Cloud, when switched on) | Expo's push service (US), then Apple (APNs) or Google (FCM): push token, generic text, ids | Delivery to phones |
| Logs and metrics (planned) | Grafana Cloud (region to choose) | Operations |
| Uptime checks (planned) | Better Stack (checks our public URLs; no customer data) | Monitoring |
| Webhooks | Wherever the organisation points them | Customer's choice |
| Slack and Teams alerts | Slack or Microsoft, to the channel the organisation chose (no person's name) | Customer's choice |
| Support mailbox | The mailbox provider (not chosen) | Support |

Not used: the online breached-password check (Have I Been Pwned) is **off by default** (`BREACHED_PASSWORD_ONLINE`);
if switched on, only the first 5 characters of a SHA-1 hash of the password leave the server. The IP-to-country
lookup uses a downloaded file (DB-IP Lite, CC BY 4.0; attribution "IP Geolocation by DB-IP" required): no data is
sent to DB-IP.
