# Brief for the lawyer

> **Prepared by the engineering side for the lawyer. Not legal advice and not a legal text.** It gives the facts of
> the product, as built in version 0.8.4 (2026-12-16), so that the Privacy policy, Terms of Service and data processing
> agreement can be written quickly and match what the software does. Everything marked "to confirm" or phrased as a
> question is for you to decide.

## 1. The product in one page

- **What it is.** A web and phone service (SaaS) in which organisations keep a register of their IT equipment (laptops,
  Chromebooks, projectors, software licences) and record who has which device, loans, repairs and stocktakes. Name:
  "Axemtra" (decided 2026-12-18; trademark not yet checked); the domain is axemtra.com (app.axemtra.com for the app).
- **Who the customers are.** Organisations, not consumers: schools (K-12), nonprofits, small and mid-size companies.
  India first, then worldwide. The service is in six languages (English, Hindi, Spanish, French, German, Arabic) and, from 0.8.12, a seventh, Bengali (a machine draft, beta).
- **Who uses it.** The organisation's staff sign in (Administrators, Asset managers, Technicians, Auditors, Viewers).
  The people who **hold** devices are recorded by the organisation and often never sign in; in schools these include
  **students (minors)**.
- **How it is delivered.** Web app, phone app (iOS and Android), and an API. One shared ("multi-tenant") service hosted
  on a server in India; files, photos and backups at Cloudflare R2 (not limited to India). Not live yet: the first
  real organisations (design partners) arrive in the Cloud beta.
- **Money.** Free plan and paid plans (Starter, Pro) by card or UPI mandate, monthly or yearly; Enterprise by written
  agreement. In India we sell directly through Indian payment providers (Razorpay; Cashfree and PayU optional) in
  rupees with 18 % GST. Outside India **Paddle is the Merchant of Record**: Paddle sells to the customer, adds and files
  local tax and invoices.
- **Company.** Altis Infonet Private Limited, GP Block, Sector V, SDF Building, Module 335, 2nd Floor, Salt Lake
  City, Kolkata 700091, West Bengal, India (founder 2026-12-23; the CIN is still to be added, F-04). One founder; engineering is done by the founder with an AI assistant (Claude) working on the code, with no
  access to production data.

## 2. Our roles (working assumption for you to confirm)

| Data | Our role | Customer's role |
| ---- | -------- | --------------- |
| What an organisation records: its people (including students), custody, photos, audit log, its users' accounts | **Processor** (DPDP: Data Processor) | Controller (DPDP: Data Fiduciary) |
| Sign-up, billing and payments, our invoices, our staff accounts, security logs protecting the whole service, the website and docs site, support correspondence | **Controller** (DPDP: Data Fiduciary) | n/a |
| A purchase through Paddle (outside India) | Paddle is the seller (Merchant of Record); we sell to Paddle | Buyer of Paddle |

Questions on roles are in section 7.

## 3. The documents needed

| Document | Notes and inputs |
| -------- | ---------------- |
| **Privacy policy** (public page; also linked from the phone app) | Must cover DPDP Act 2023 and Rules, GDPR and UK GDPR. Facts: [data-inventory.md](data-inventory.md). **Published 2026-12-29** at `/privacy` as the final text (no draft banner; written by the engineering side from the DPDP Act and Rules, the GDPR and the product facts; it resolves the discrepancies of section 6; English binding; Grievance Officer: Neil Basu, Co-Founder). Please review |
| **Terms of Service** (organisation customers) | **Published 2026-12-29** at `/terms` as the final text, with the product rules of section 4 and the **refund policy** Paddle requires (decided: a full refund within **14 days of the first payment** of a new subscription, plus the automatic refunds of 4.3; renewals and plan changes otherwise not refunded). Acceptance recorded as `LEGAL_TERMS_VERSION` 2026-12-29. Please review |
| **Data processing agreement** (organisations as controllers) | GDPR Art. 28 content; for EU customers the Standard Contractual Clauses (we are in India; Module 2 controller-to-processor, and Module 3 for our subprocessors), for UK customers the IDTA or the UK Addendum to the SCCs; DPDP processor terms. Subprocessors: [subprocessors.md](subprocessors.md). Security measures (annex): [security-page-draft.md](security-page-draft.md). Breach help: [incident-response.md](incident-response.md) |
| **Subprocessor list** (public page) | [subprocessors.md](subprocessors.md); several providers are not chosen yet |
| **Account deletion page** (required by Apple and Google for the app) | **Published 2026-12-29** at `/delete-account` (website and web app, draft notice removed); facts in [data-inventory.md](data-inventory.md) section 4.2 |
| **Cookie notice** | Probably minimal: the website and docs set **no cookies**; the web app sets only sign-in cookies and stores preferences in the browser; payment providers' scripts load only at checkout ([data-inventory.md](data-inventory.md) section 5). Is a notice or consent needed (ePrivacy / UK PECR for EU/UK users)? |
| **Security / vulnerability disclosure policy** (F-11) | A short page; draft wording in [security-page-draft.md](security-page-draft.md) |
| **Design-partner agreement** (F-11) | For the beta organisations |
| **App store privacy answers** | Our draft answers: [store-readiness.md section 3](../engineering/store-readiness.md); please confirm |
| **Attribution** | The IP-to-country data (DB-IP Lite, CC BY 4.0) requires "IP Geolocation by DB-IP" with a link to https://db-ip.com on a legal page. **Done** (2026-12-29): the last section of the Privacy policy |

## 4. Product rules the Terms must state (as built, with the source)

### 4.1 Plans and limits (`apps/api/src/control-plane/plans.ts`, guide 21)

| | Free | Starter | Pro | Enterprise |
| - | ---- | ------- | --- | ---------- |
| Active assets (retired, disposed, archived do not count) | 250 | 500 | 2,500 | 10,000+ by agreement |
| Users | Unlimited | Unlimited | Unlimited | Unlimited |
| Software licences | 25 | Unlimited | Unlimited | Unlimited |
| Files and photos | 1 GB | 10 GB | 50 GB | 250 GB to start, by agreement |
| Audit log kept (maximum) | 1 month | 12 months | 36 months | 36 months or as agreed |
| API requests a minute | 60 | 120 | 600 | By agreement |
| Limit a person to a site | No | Yes | Yes | Yes |

- **One Free organisation per email address**; more organisations need a paid plan.
- **Over the asset limit**: nothing is deleted; reading, changing, checking in, retiring and exporting always work;
  adding is refused. Paid card plans (Starter, Pro) have a **soft limit**: 30 days and up to 20 % over, with a warning,
  then the limit applies. Free and invoiced plans have a hard limit.
- **Over the storage limit**: new uploads refused; nothing deleted; Administrators reminded monthly.
- **Over-storage clean-up rule (decided 2026-12-10, ED-81; built in 0.8.5 but switched OFF, ED-94, M6-TOPS-05; the
  Terms must state it before it is switched on; to confirm with the lawyer):** after **12 months continuously** over
  the plan's storage, with warnings **30 and 7 days** before (a late warning moves the day) and a full data export made
  first (kept until 30 days after the day), the **oldest files are removed down to the limit**, never further. Never
  removed: files of open repairs, unfinished stocktakes or imports, signatures of open check-outs, files uploaded in
  the last 30 days; nothing of invoiced (Enterprise) plans or of an organisation on legal hold. The record of a removed
  file stays (name, size). Until it is switched on nothing is deleted.
- **Smaller plan and the audit log**: a shorter audit retention applies **30 days** after the Administrators are told.
- **API**: a 6-month deprecation promise for API changes (decided in 0.6.2).

### 4.2 Prices, payment, renewal (`docs/engineering/payments.md`, guide 21)

- Prices per plan, period and currency are set by us in our console (not in the code). India: INR plus GST 18 %.
  Outside India: USD, EUR, GBP and others through Paddle, which adds the local tax. Prices are provisional until the
  public launch.
- Paid monthly or yearly **in advance**; **renews automatically** until cancelled.
- India (RBI e-mandate rules): the renewal is requested about 48 hours before the renewal date and the payer's bank or
  provider sends a pre-debit notice; renewals **above INR 15,000** need the customer's approval each time.
- **Price changes**: a lower price applies from the next renewal; a higher price applies to an existing subscription
  only for renewals starting **30 days** after we email the customer.
- **Failed payment**: retried (after 48, then 72 hours); the plan keeps working for **7 days of grace**; then the Free
  limits apply. Data is never deleted for non-payment.
- **Enterprise (invoiced)**: after the contract end, **14 days** of grace (or as agreed), then Free limits.
- **The customer's location**: a payment in a currency other than INR made with an Indian card or UPI, or (if the card
  country is not reported) from a billing or IP country of India, is **refused and refunded in full**; the customer is
  asked to pay in rupees with GST. A payment in INR with a card issued outside India is treated as an export (the GST
  part refunded with a credit note).

### 4.3 Cancellation, plan changes and refunds (as the code behaves)

- **Cancel** (Administrator, Plan and billing): no more renewals; the plan works until the end of the paid period,
  then the grace, then Free. **Nothing already paid is refunded.**
- **Change plan**: the new plan is paid and starts at once; **unused days of the old plan are not refunded or
  credited** (the page says so before paying). Exception: a Paddle subscription is changed in place and **Paddle
  prorates** the difference with the next renewal.
- **Automatic full refunds** built into the product: (1) a paid sign-up whose organisation is not created within
  **7 days**; (2) a payment for a checkout that had already expired (after 24 hours); (3) the same payment made twice;
  (4) a renewal debit that could not be stopped after the customer cancelled inside the debit window; (5) a payment
  refused for the customer's location (4.2). Plus the GST part for a foreign card paying in INR.
- **Other refunds** are at our discretion: an operator can refund all or part of a payment (with a GST credit note in
  India, an adjustment approved by Paddle outside India). **A refund does not change the plan.**
- **Refund policy** (decided 2026-12-29, in the published Terms): a full refund of the first payment of a new paid
  subscription when an Administrator asks within 14 days of it; the automatic refunds above; renewals and plan
  changes otherwise not refunded, except where the law requires.

### 4.4 Data, export, deletion, suspension

- **Data export**: an Administrator can download all of the organisation's data (CSV, JSON and files) at any time, on
  any plan, also after a paid plan ends (the organisation then is on Free with all its data). Each export file is
  deleted after **7 days**.
- **A user deletes their account**: switched off at once, personal data erased **7 days** later (cancellable until
  then); the organisation's records stay with "Erased person". The only Administrator cannot.
- **Suspension**: a manual action by us (operator console); nobody of the organisation can sign in; nothing is
  deleted; can be lifted. There is **no automatic suspension** for non-payment (4.2).
- **Deleting an organisation** (since 0.8.5, ED-94): we **cancel** it in the operator console (on the customer's
  request or when the contract ended); it is suspended at once, its data kept for **30 days** by default (we may choose
  30-365), its Administrators are emailed the day and how to get their data (they write to support; we send the full
  export), and emailed again **7 days before**. On the day it is deleted automatically: every record, file and
  sign-in; kept: invoices (statutory), our audit record of the cancellation and the purge, and a tombstone without
  personal data (hashes of the slug and name, dates, counts), kept indefinitely. Until the day we can undo the
  cancellation. A **legal hold** set by us stops every deletion. **The 30-day window, the tombstone and who may ask for
  a cancellation: to confirm with the lawyer** (the draft Terms say "[after N days]").
- **Backups** (planned, not built): encrypted, kept **35 days**; deleted data may remain in backups that long.

### 4.5 Support access

Our staff can see an organisation's data **only** after one of its Administrators grants support access (1 hour,
24 hours or 7 days; read-only unless "allow changes" is chosen), for at most one hour per session, with a reason the
customer sees, an email to the Administrators at each start, a full activity record, and a fixed list of things support
can never do. Details: guide 24 and [security-page-draft.md](security-page-draft.md).

### 4.6 Acceptable use (what the product enforces, for the Terms to mirror)

Per-plan API rate limits; sign-up limits per email and address; one Free organisation per email; uploads virus-scanned
and infected files blocked; webhooks and importers cannot target private or internal network addresses; security
testing only with written permission. The draft's list (no unlawful use, no malware, no access to others' data, no
resale) fits the product.

## 5. Facts the lawyer will most need

1. **Children's data**: schools record students (kind `student`: name, email, student number, class or department,
   notes, which device they have). Students normally do not sign in. The product has no age field and no parental
   consent feature.
2. **Transfers outside India**: files, photos, exports and (planned) backups at **Cloudflare R2**, which cannot be
   limited to India; the email provider (not chosen) may be abroad; Paddle abroad; logs (planned) at Grafana Cloud.
   Released in 0.8.9 (ED-102): the operator can move the files to **Amazon S3** (a Mumbai region exists); Cloudflare then
   still holds the encrypted backups.
3. **Location evidence with payments**: billing country, the **country** of the IP address and the card's issuing
   country are stored with every payment and on the invoice; refused payments are logged with that evidence.
4. **What we keep about cards**: network and last 4 digits, issuing country, the provider's token; never the card
   number.
5. **Logs with IP addresses**: audit log, sessions, security events and server request logs contain IP addresses and
   user agents. Since 0.8.5 each has a retention period (a proposal to confirm, section 7 question 6; F-1 fixed); the
   server request logs' period is set in the Cloud set-up (F-9).
6. **No marketing email, no analytics, no advertising** anywhere in the product, website or app.
7. **Erasure is partial by design**: records stay with "Erased person" so the organisation's history stays whole; the
   audit log keeps old values until its retention ends (section 6, F-5).

## 6. Findings: where the current drafts or the product do not match (proposed corrections)

The site's drafts were **not changed** (they are for you to rewrite). Proposed corrections:

| # | Draft text (website) | What the code does | Proposed correction |
| - | -------------------- | ------------------ | ------------------- |
| D-1 | Privacy: "Card and UPI details are handled by our payment provider [Razorpay] and never stored by us" | Four providers (Razorpay, Cashfree, PayU in India; Paddle abroad as seller). We store card network, last 4 digits, issuing country, provider tokens, payer mobile number | Name all providers and Paddle's role; say what we keep |
| D-2 | Privacy: "The service is hosted in {region} [India]" | Files, photos, exports and planned backups at Cloudflare R2, not limited to India; email, Paddle and logs may be abroad | Add the transfers and their safeguards |
| D-3 | Privacy, data list | Missing: payment location evidence (billing, IP and card country); the phone's device name, model and random id; sign-up IP and user agent; support message metadata (app version, user agent) | Add |
| D-4 | Privacy: "error reports" | No error tracking is integrated yet (GlitchTip planned, self-hosted on our server) | Keep generic or say "when enabled" |
| D-5 | Privacy retention: "audit log ... 1 to 36 months" | Correct, but after erasure the audit log keeps old before/after values, IP addresses and user agents until it expires; asset history kept 84 months. Since 0.8.5 the other logs have periods too (sessions 90 days after they end, security log 12 months, notifications 12 months, support messages 24 months, sign-ups 30 days; proposals, [data-inventory.md](data-inventory.md)) | Say so, with the periods once confirmed |
| D-6 | Privacy and Terms: "When an organisation leaves, all of its data is deleted [within N days]" / "[after N days]" | Since 0.8.5 (ED-94): an operator cancels the organisation; deleted automatically 30 days later (configurable), after a last email 7 days before; invoices kept | Write "30 days after the cancellation" once the lawyer confirms the window |
| D-7 | Privacy: "Billing records are kept as long as tax law requires [N years]" | Since 0.8.14 (founder 2026-12-30, ED-112): invoices, credit notes, payments, refunds and their subscriptions are kept 8 whole financial years after the year of the payment's last record (after an organisation's deletion without the payer's name, email and phone), then deleted | Published as "8 years"; confirm the count from the end of the financial year |
| D-8 | Terms: "billed ... in Indian rupees, plus GST, through our payment provider" | Prices per currency; India in INR with GST; abroad through Paddle with local tax; the customer chooses among offered providers | Rewrite |
| D-9 | Terms: over the limit "cannot add more until it upgrades" | Starter and Pro by card: soft limit of 30 days and 20 % | Add the soft limit and the storage rules, including the 12-month rule |
| D-10 | Terms: "We may suspend an organisation for unpaid invoices [after N days]" | Non-payment leads to 7 days of grace, then Free limits; never suspension | Align (or decide a new rule) |
| D-11 | Terms: export "also after a paid plan ends [for N days]" | Export always available, also on Free, until the organisation is deleted | Align |
| D-12 | Terms: "[Refunds, cancellation and the end of a paid period]" | The rules of section 4.3 | Use section 4.3; add a refund policy |
| D-13 | Security page: "Sessions end after 30 minutes without use and after 12 hours at most" | True on the web; the phone app's sign-in lasts up to 90 days (30 days unused). Since 0.8.5 a sign-in from a new device (not seen in 90 days) sends a "New sign-in" email | Add the phone; the new-device email may be mentioned |
| D-14 | Security page: "Every connection to the service uses HTTPS" | Depends on the production edge, not built yet | Keep, but check at launch |
| D-15 | Delete-account page: "Backups are overwritten on their normal schedule" | No backups yet; planned 35 days | State the period once built |
| D-16 | Privacy: "inform ... the Data Protection Board of India as the law requires" | For customer data we are processor; the customer notifies the Board | Split by role ([incident-response.md](incident-response.md) section 6) |
| D-17 | Privacy: "This website sets no advertising or analytics cookies" | The website sets no cookies at all (two preferences in browser storage); payment scripts at checkout in the web app may set cookies | Reword in the cookie notice |

**Product gaps found while checking (for the founder and engineering; they affect what the texts can promise).**
F-1, F-2, F-3, F-6, F-7, F-8 and F-9 were fixed in 0.8.5 (ED-93, AUDIT B.121), the invitation part of F-6 in 0.8.6
(AUDIT B.125), and a signed-in person's new organisation in 0.8.6 too (AUDIT B.129); the periods chosen are PROPOSALS for you to confirm (section 7 question 6):

| # | Gap |
| - | --- |
| F-1 | **Fixed in 0.8.5.** Was: no time-based deletion for expired sessions, `security_event`, operator sessions and the operator audit, notifications, Contact support messages. Now the daily retention job deletes them after a period set by environment (proposals): sessions 90 days after they end (`RETENTION_SESSION_DAYS`), security log 12 months, operator audit 24 months (its purge, erasure and billing records kept), notifications 12 months, support messages 24 months after their last change; batched, each batch in our operator audit |
| F-2 | **Fixed in 0.8.5.** Was: ended sign-ups deleted only when a later sign-up triggered the clean-up. Now the same daily job clears an expired sign-up's password and link hashes one day after it expires and deletes the row 30 days after it ended (`RETENTION_SIGNUP_DAYS`) |
| F-3 | **Fixed in 0.8.5.** Erasure now also clears `tenant_plan.signup_email`, the operator console's owner address, the organisation's sign-ups of that address and, when no login still uses it, the sign-ups and security events naming it. A test searches every text and JSON column of the database for the address after an erasure. Kept on purpose: the audit log's old values (F-5) and the billing records (invoices, the payer, the invoice address; section 7 question 6). Clearing the sign-up email means that address's organisation no longer counts for the one-Free-organisation rule |
| F-4 | ~~No automatic organisation deletion and no timing (D-6)~~ Built in 0.8.5 (ED-94): cancel, 30 days (configurable), last notice 7 days before, automatic purge, legal hold, tombstone. The window is to confirm (question 10) |
| F-5 | Erasure keeps the audit log's old values, IPs and user agents, free-text notes in other records and custody photos (open question already in STATUS: "scrub them instead?") |
| F-6 | **Fixed (sign-up in 0.8.5, invitations in 0.8.6).** Sign-up has a required "I agree to the Terms of Service and the Privacy policy" checkbox linking to the website's /terms and /privacy; the API refuses a sign-up without it and records the time and the version of the texts (`LEGAL_TERMS_VERSION`, a date) on the sign-up and on the login; it is in the organisation's data export. Since 0.8.6 the same applies to people who join by invitation (including an organisation's first Administrator invited by us): the invitation email links both texts (in the reader's language) and says that accepting means agreeing to them, the accept-invitation page has the same required checkbox, and the API refuses an acceptance without it and records the time and version on the login (and the version in the organisation's audit log). The sign-in page, the Help page and the account menu link both texts. Existing accounts are not asked again (section 7 question 14). Since 0.8.6 (AUDIT B.129, founder decision 2026-12-18) a person who already has a login and creates or joins another organisation from inside the app gets the acceptance recorded on the new login too: their earlier acceptance is copied (with its original time) when it was for the texts in force; when it was for an older version, or they never accepted (an account from before 0.8.5), they must tick the same box first and the acceptance is recorded at that time; the organisation's audit log says which (copied or accepted). Since 0.8.7 (AUDIT B.131) a sign-up started before 0.8.5 (or before the texts changed) asks for the same box before it creates or joins an organisation; it no longer gives a login without an acceptance. Still without one: logins made before 0.8.5 (sign-ups) or 0.8.6 (invitations), and a user an Administrator creates without an invitation who then sets a password with Forgot password (section 7 question 14). Not asked: our App Review demo account (our own) |
| F-7 | **Fixed in 0.8.5.** The "New sign-in" email is sent after a sign-in (web or phone, after any second factor) from a device not seen for that login in the last 90 days: the time, the device (the phone's name, or the browser and system) and a "This wasn't me: secure my account" link; no IP address and no place (we do no location lookup). Never for the first sign-in of an account, nor for support sessions; at most 3 an hour per person. The device is recognised by a random cookie (`__Host-at_device`, 400 days, HttpOnly) or by the phone app's own random id, stored only as a hash ([data-inventory.md](data-inventory.md)) |
| F-8 | **Fixed in 0.8.5.** An Administrator erases a person without a login from the person page (Erase, with a confirmation that says what goes and what stays as "Erased person"). The same erasure as our `person:erase`, run by the scheduler within minutes, recorded in the organisation's audit log and our operator audit. A person with a login is erased by deleting the account (unchanged) |
| F-9 | **Documented in 0.8.5.** The application stores no request log; the Cloud set-up must keep the reverse proxy's and the platform's request logs (IP, user agent) at most 30 days (a proposal; CERT-In may require 180 days, section 7 question 4) ([data-inventory.md](data-inventory.md)) |
| F-10 | Backups are not built; the deletion page already mentions them |

## 7. Open questions for the lawyer

1. **Roles.** Are we a processor for everything an organisation records, including its users' accounts and the audit
   log? Is support access (our staff viewing data with the customer's permission) processing on instructions? Is Paddle
   an independent controller (as seller), and does our privacy policy need to say anything about Paddle's checkout?
2. **Children.** Schools record students. Who must obtain verifiable parental consent under the DPDP Act and Rules,
   and does any exemption for educational institutions apply? What must the Terms and DPA require of schools? What
   about GDPR Art. 8 and the UK Children's Code for schools in the EU/UK (no child signs in)?
3. **Cross-border transfer.** Cloudflare R2 cannot be limited to India. Is this acceptable under DPDP Act s.16 and the
   Rules, and what do we tell customers? For EU/UK customers: SCC modules, UK IDTA/Addendum, transfer impact
   assessment for India. If the files move to Amazon S3 later: how many days before must customers be told, and may they
   object?
4. **Breach notification.** Confirm the timelines and content in [incident-response.md](incident-response.md) section 6:
   DPDP Rules (without delay, and a detailed report within 72 hours; from when the rule applies), GDPR Art. 33/34,
   and whether the **CERT-In directions** (6-hour reporting, 180-day log retention in India) apply to us.
5. **EU/UK representative.** Do we need an Art. 27 representative in the EU and the UK once we have customers there?
6. **Retention periods**: built in 0.8.5 as PROPOSALS to confirm or change (each set by environment, see
   [data-inventory.md](data-inventory.md)): sessions 90 days after they end, security log 12 months, operator audit
   24 months, notifications 12 months, support messages 24 months after their last change, ended sign-ups 30 days,
   server request logs 30 days. Still to set: the audit log after erasure (scrub or keep), invoices and payment evidence
   (statutory period under the CGST Act and income tax law), the location evidence of refused payments.
7. **Location evidence.** Is recording billing, IP and card country with each payment enough to support an export of
   services (IGST Act s.2(6)) and how long must it be kept? Does the privacy policy need a specific purpose and basis
   for it?
8. **Lawful bases / DPDP grounds.** For each purpose of our own data (sign-up, billing, security logs, support): consent
   or legitimate use under DPDP s.7, and the GDPR legal basis.
9. **Cookie notice.** Is consent needed for the payment providers' scripts at checkout (EU/UK)? Is the browser storage
   of preferences "strictly necessary"?
10. **Terms.** The refund policy (section 4.3, Paddle needs one); the purge rule after leaving (D-6; built with a
    30-day window, 4.4: is 30 days right, and may the tombstone be kept indefinitely?); the 12-month storage rule (4.1,
    built and switched off until the Terms state it); liability cap; governing law and courts ([city]); price-change notice (30 days built); service
    level (none promised; support targets proposed in [support-process.md](support-process.md)); suspension rules.
11. **Grievance Officer.** Requirements for the name, contact and response time under the DPDP Rules.
12. **App stores.** Confirm the App Privacy and Data safety answers ([store-readiness.md](../engineering/store-readiness.md)
    section 3) and whether the account-deletion rule applies to accounts an organisation creates.
13. **AI assistance.** Engineering uses an AI assistant on the code only. If production data were ever shared with it,
    what contract and disclosure would be needed?
14. **Terms acceptance (0.8.5; invitations 0.8.6).** Sign-up, and since 0.8.6 accepting an invitation, records the
    acceptance of the Terms and the Privacy policy with a version date. Accounts from before (0.8.5 for sign-ups, 0.8.6
    for invited people) accepted nothing in the product. Must they accept on their next sign-in, or when the texts change? (Nothing forces a re-acceptance today, except one case since 0.8.6: a person who creates or joins another organisation from inside the app is asked again when their acceptance is not of the texts in force, AUDIT B.129. Is copying an earlier acceptance of the same texts to the new organisation's login acceptable, or must each organisation's login be accepted separately?)
    **Still open (0.8.7, AUDIT B.131):** logins without any recorded acceptance exist and stay so until you decide:
    every login made before 0.8.5 (sign-ups) or 0.8.6 (invitations), and a user an Administrator creates without an
    invitation (`send_invite: false`) who then sets a password with Forgot password. (A sign-up started before 0.8.5
    and finished later now asks for the box.) (a) Should such a person be asked to agree on their next sign-in (a
    screen before the app, nothing else possible until they tick)? (b) When the Terms or the Privacy policy change (a
    new version date), should everyone be asked again at their next sign-in, or is notice by email with the new
    texts enough? (c) Is an Administrator who creates a user directly accepting on that user's behalf, or must the
    user accept themselves?
15. **New sign-in email and device cookie (0.8.5).** Is the device cookie `__Host-at_device` (a random value, kept 400
    days, used only to recognise a known device for the security email) strictly necessary, or does it need consent?
16. **One contact address.** Confirm one shared `support@` address is acceptable as the privacy/grievance contact
    (DPDP/GDPR): the founder chose only `support@axemtra.com` (and the send-only `noreply@`), no `privacy@` or
    `security@`. Privacy requests have legal deadlines, so support staff must recognise them (support-process.md
    section 2).

## 8. Open questions for the founder

1. Company name, registered address and GSTIN (F-03, F-04, F-25); the product name Axemtra and the domain axemtra.com
   are decided (2026-12-18), the trademark search is still to do.
2. The Grievance Officer. There is one contact address, `support@axemtra.com` (founder 2026-12-18: only `support@`
   and the send-only `noreply@`): it is also the privacy, grievance and security contact.
3. The server provider (VPS in India), the email provider and the support mailbox provider ([subprocessors.md](subprocessors.md)).
4. The refund policy beyond what the product does (section 4.3).
5. When to delete a cancelled organisation's data (D-6): built in 0.8.5 (ED-94) with a 30-day window and a 7-day last notice; confirm the window with the lawyer (question 10).
6. The support response targets ([support-process.md](support-process.md) section 4).
7. A deputy for incidents ([incident-response.md](incident-response.md) section 2).
8. Whether to keep the interim external security test before the first partner's data (F-29) and when the pen test
   happens (F-21).
9. (0.8.5) Erasing the person who signed an organisation up clears its sign-up email, so that address may then get a
   new Free organisation (the one-Free-organisation rule counts sign-up emails). Acceptable, or keep a hash of it?
10. (0.8.5) The retention periods above (section 7 question 6) are proposals: confirm them with the lawyer, then set
    the `RETENTION_*` values in production if they change.
