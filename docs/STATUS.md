# Project status

_Last updated: 2026-12-31 (the phone app linked to Expo, its first Android build and Google Play internal testing published, the Play forms filled (store-readiness.md section 7), the listing pictures waiting for the logo; in 0.8.14, not yet released: the fixes of the deep audit of 2026-12-30: billing work that survives errors and restarts and no charge for closed organisations (AUDIT B.159, ED-111), forms only on the payment URLs (B.160), no internals in public material (B.161), data-lifecycle gaps (B.162), payment records kept 8 years (B.163, ED-112), the phone asks before Sign out deletes unsent actions and its Privacy link works (B.164), compressed pages, the long CI suites on main and the website tests required (B.165, ED-113), the Privacy policy on Cloudflare, a security reporting address and security.txt, /ui out of production (B.166); v0.8.13 released 2026-12-29: the final Privacy policy and Terms, the company CIN; **the sales demo organisation** with a reset button (ED-110, AUDIT B.153), built and tested locally; not yet created on the live server; **the receiver's confirmation** (V1.1-6, ED-109, AUDIT B.152), built and tested with fake mail; not tried on a real phone or a real mail provider; **Slack and Microsoft Teams alerts** (V1.1-3, ED-108, AUDIT B.151), built and tested against fake servers only; **a calmer asset page**, the rare actions in a More menu and the
overview in two columns of cards; v0.8.12 released 2026-12-23: **Bengali as the seventh language, with Latin digits** (ED-106, AUDIT B.149), the domutils security fix, over-the-air fixes decided (ED-107); v0.8.11 released 2026-12-22: **Sign in with Google and Microsoft in the phone app** (ED-105, AUDIT B.148), **PgBouncer 1.26.2** with nine security fixes and libraries brought up to date (AUDIT B.147), Settings > Support access uses the width of the screen; v0.8.10 released 2026-12-22: **the full product on a small shared Coolify server for testers** (ED-104, AUDIT B.145), **retried and checked image uploads and the database image without known weaknesses** (AUDIT B.146), dependency audit findings closed, **SAML single sign-on moved to v1.1** (founder 2026-12-22); v0.8.9 released 2026-12-21: **the operator's logo, browser tab icon and iPhone home screen icon** in the web app, the operator console, the website and the documentation site (ED-103, AUDIT B.141 to B.144); **Storage in the operator console's Settings**, Cloudflare R2 or Amazon S3 (ED-102, AUDIT B.140, migration 1020); v0.8.8 released 2026-12-21: **renewals fixed on the scheduler** (AUDIT B.139); **Settings in the operator console** (Email, Branding, General; ED-101, AUDIT B.137) and **the operator console's side panel** (AUDIT B.136); v0.8.7 released 2026-12-21: **one R2 bucket** for the files and the database backups (ED-97 amended, AUDIT B.135); **the product name is Axemtra, the domain axemtra.com, the store id `com.axemtra.app`** (founder decisions 2026-12-18, ED-100, AUDIT B.134; Trackora, chosen the same morning (B.133), was superseded the same day before any release; trademark search, domain ownership and DNS still to do); **Sign in with Google and Sign in with Microsoft** (ED-98, AUDIT B.130; off until the founder registers the two apps); **Stripe as a payment provider for customers outside India** (founder decisions 2026-12-18, ED-99, AUDIT B.132, migration 0990; built without a Stripe account against a fake Stripe server): next to Paddle, never in India and never INR; Stripe Billing renews, **we stay the seller with our own invoice for every payment** (an export of services) and our credit note for every refund; Stripe Tax optional and shown apart on our invoice; the account, test-mode check, Stripe Tax and the accountant's questions are with the founder (FOUNDER-TODO); v0.8.6 released 2026-12-18: **a signed-in person's new organisation carries their Terms acceptance, or asks again** (AUDIT B.129, founder decision 2026-12-18); AUDIT B.127: **a main site (head office) per organisation**,
preselected for new assets on the web and the phone (migration 0960); the operator console's **Prices checks** (yearly
against monthly, the plan ladder, a currency out of line at approximate rates; never blocking), a searchable **country
picker** for the currency exceptions, and an **"Already added"** note in Add provider; the website's headline and
wording without "small"; **invited people agree to the Terms of Service and the Privacy policy** (lawyer brief F-6 finished, AUDIT B.125: the invitation email links both texts, the accept-invitation page has the required checkbox, the acceptance and its version are kept on the login); v0.8.5 released 2026-12-17: **usage and errors per organisation in the operator console** (M6-TOPS-03, ED-96, AUDIT B.124: counted in memory by every process, stored per hour for 30 days and per day for 13 months, the Usage page and the Usage column, sort and filter of Organisations, no personal data); **database backups with a timed restore drill and monitoring ready to switch on** (pgBackRest to an S3-compatible bucket, the drill script, error tracking for GlitchTip, alert rules and runbooks, `tenant:export`; AUDIT B.117); **the load test and capacity model of one server** (M6-MON-04, AUDIT B.118, [engineering/capacity.md](engineering/capacity.md)): one 4 vCPU / 8 GB server serves about 50 requests a second well, about 250 organisations or 1 million assets; the api's database pool 20 by default and `503` with `Retry-After` when it is exhausted; **security hardening without an outside account**: an enforcing Content Security Policy with per-page script hashes for the web app, the website and the docs (SR-16), read-only, non-root containers without capabilities, a nightly OWASP ZAP scan of a local production-like stack with two server errors found and fixed, the ASVS L2 table re-walked; ED-92, AUDIT B.119; v0.8.4 released 2026-12-16: **Paddle as the Merchant of Record outside India built without a Paddle account** (ED-89, AUDIT B.116, migration 0870; the client's sandbox check pending, FOUNDER-TODO); v0.8.3 released 2026-12-16: the public documentation site apps/docs, AUDIT B.113; the customer's location from evidence, the billing country, the client IP address's country and the card's country recorded with every payment; a payment not in INR from a customer the evidence places in India (an Indian card or UPI) refunded in full and the customer asked to pay in rupees with GST; a saved Indian card on a non-INR plan never charged automatically, AUDIT B.114, ED-88 amendment, migration 0860; v0.8.2 released 2026-12-16: payers outside India, the currency and why, the tax sentence by currency, UPI AutoPay only in INR and each provider's Currencies accepted, AUDIT B.112; the fixes of the independent security review of tenant isolation, AUDIT B.111: a location administrator no longer gets organisation-only notifications (webhook addresses, plan notices, support sessions, deleted accounts), an API key or the phone app cannot grant or revoke support access, `operator:reset` ends support sessions; the fixes of the independent security review of authentication and sessions of 2026-12-16, AUDIT B.110: two-step verification can no longer be bypassed by sign-ins opened before the person enrolled, lockouts hold against parallel attempts, a disabled login stays disabled when its deletion is cancelled, operators cannot be locked out by a stranger, one Free organisation per mailbox holds against parallel calls, invalid credentials are throttled, site Administrators fall under the "Administrators" two-step policy; the fixes of the independent security review of 2026-12-16 on data input and output, AUDIT B.109: outbound requests with a total deadline and webhooks posted with no transaction open, the Snipe-IT importer's staging bounded by the plan, ClamAV rejecting what it cannot scan to the end and Office files checked as Office files, upload links that work once and a data export that leaves out a file changed after its scan, photos without EXIF/GPS by default; Arabic as a beta draft everywhere, with its glossary, and the last English leftovers of the translators' list, AUDIT B.108; the right-to-left groundwork for Arabic, AUDIT B.106; what the translators found after 0.8.1, AUDIT B.107: an amount typed with a decimal comma was saved 100 times too large (web and phone), now typed amounts and decimal numbers follow the person's regional format and ambiguous input is refused, notification phrases written per recipient in their language, whole sentences instead of glued pieces, the missing plural forms, real values instead of numbers written into texts, one spelling "email"; v0.8.1 released 2026-12-15: the website shows the prices the app charges, in the visitor's currency, from the new public `GET /v1/public/prices` (ED-88 amendment, AUDIT B.105); the fixes of the independent payments security review of 2026-12-15 and the GST rule of a payment: an Indian card always pays GST, a foreign card is an export; step 2 of the international plan, the public website in Hindi, Spanish, French and German and Devanagari in invoice PDFs, AUDIT B.102; v0.8.0 released 2026-12-15, step 1 of the international plan: phone texts in message files (B.98), prices per currency and the customer's choice of provider (ED-88, B.99, migration 0798), language and regional format (ED-87, B.101, migration 0830), and the organisation's country, first day of the week and financial year, billing details for any country with tax IDs, the operator's country and paying-country columns and filters; ED-86, AUDIT B.100, migration 0815; international product decided, plan decision 37, [INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md); v0.7.2 released 2026-12-15: the mobile number on paid sign-ups, the operator's Refund with its GST credit note, warnings on the routing rules (AUDIT B.97); v0.7.1 released 2026-12-14: Cashfree and PayU as payment providers (AUDIT B.94, B.96); the customer chooses Pay by card or UPI AutoPay before the Razorpay checkout, since a recurring order carries one method (founder's test-mode finding, AUDIT B.95); the operator's Organisations table tidied; v0.7.0 released 2026-12-14: several payment providers managed in the operator console, our own subscriptions, renewals on a saved payment method and GST invoices, Razorpay through recurring payments (ED-85, plan decision 36, migrations 0780, 0790); v0.6.9 released 2026-12-14: time zones, the organisation's day and mails at 08:00 local, a person's own zone (ED-84, migration 0740); erasing a person clears the text and user agent of their Contact support messages, migration 0740; v0.6.8 released 2026-12-11: Contact support emails are sent again (the worker could not send them in 0.6.7), a read-only Support requests page in the operator console, the app's Help page links to the guides on the public website, SAML marked "coming soon" on the plan lines; v0.6.7 released 2026-12-11: Help and support with Contact support (ED-83), the public website `apps/site` with the brand as settings, form labels say "(optional)" instead of "(required)", no operator approval of a second Free organisation, the operator console with one Actions menu per row, organisation search and filters, the audit log in plain words with details, grouped support sessions and CSV export, and a one-line support badge; one eye on password fields in Edge; the Usage card tidied; v0.6.6 released 2026-12-11: plan limits (storage per plan, the plan's audit retention, import and export quotas, refunds of unfinished paid sign-ups, ED-81), Settings > Plan and billing redesigned, storage over the plan with monthly reminders, the support console (a customer-approved, time-boxed and audited support session for our staff, ED-82), the sign-in page without the Delete your account link; Cloud set-up decided 2026-12-10: Coolify with PostgreSQL on the server, backups and files in R2, GlitchTip, plan decision 35; v0.6.5 released 2026-12-10: Delete my account on the web and the phone (switched off at once, erased after 7 days, cancellable; the last Administrator refused; the public deletion page; ED-80); Expo SDK 58 patch updates; v0.6.4 released 2026-12-10: the 404s of background page pre-loads on a Windows-built web export fixed in the static server (ADR-0002 amendment); provisional rupee prices, plan decision 34; v0.6.3 released 2026-12-10: Razorpay payments (subscriptions for Starter and Pro, checkout verified by signature and a fetch, webhooks, grace after a failed payment, the soft limit on paid card plans; ED-79); v0.6.2 released 2026-12-10: signing in finishes an unfinished sign-up; the mailed link asks for the sign-up password (a second sign-up never replaces it); a second Free organisation must be paid and the approval-request operations are removed; the API deprecation promise is 6 months; Razorpay chosen (decision 33); v0.6.1 released 2026-12-09: plans and entitlements (Free 250, Starter 500, Pro 2,500, Enterprise; the active-asset meter; the operator's Plan action) and public self-service sign-up with one Free organisation per person (ED-77, ED-78); v0.5.6 released 2026-12-09: the four bugs of the automated M5 checklist run fixed (Snipe-IT Test connection, custom fields kept, words instead of codes in reports, plurals), the M5 performance pass (51 operations within budget at 2 x 50,000 assets; reports under concurrent load, faster exports), demo webhooks start paused; v0.5.5 released 2026-12-08: API keys acting for their owner, per-organisation rate limits, the UI-API parity gate, examples and a fix per error for every operation, developer docs, a Postman collection, the conformance suite, ED-75, ED-76; v0.5.4 released 2026-12-08: webhooks (signed, retried, SSRF-safe, a delivery log with replay, demo data) and the audit log screen with retention, ED-73, ED-74; v0.5.3 released 2026-12-08: reports, the Reports overview and the dashboard widgets, with the 0.5.2 Snipe-IT importer released in it, ED-71, ED-72; v0.5.1 released 2026-12-07: software licences on the web and the phone, the fixes of the external test report of 2026-12-04, and released with it: 0.4.0 Cloud beta work, the operator console, Switch organisation and the first-run set-up guide, ED-58, ED-59, ED-60; 0.3.7 released in v0.5.1: web camera scanning, **Scan with camera** in the scan panel, stocktake counting and the loan desk with the browser's detector or a ZXing WebAssembly fallback, ED-57; v0.3.6: the app redesigned to the founder's design, System / Light / Dark and eight accent colours on Me, five tabs with Assets and a raised Scan button, Home counts and a 12-week trend from the new `GET /v1/assets/summary`, ED-55; v0.3.5: stocktake on the phone and the web: count a room, a saved filter or a category by scanning, several people at once, finish with mark lost or move through the asset services, the variance CSV, stocktake permissions never for the Viewer, migration 0230, ED-51, ED-52, ED-53; a checked-out asset found during a count reads "Checked out, found here" with Check in here and never a Move to where it is registered, Flag for review on the server, migration 0231, ED-54; with it the picture clean-up, ED-48; v0.3.4: loans and returns by scanning on the phone with the web desk's rules, the repair log on the phone, quick-create from an unknown scan for asset managers, the card's repairs and custody photos, every write through the retry queue, ED-49, ED-50; check-out and check-in photos on the web; v0.3.3: check out, check in and transfer from the phone with photos, Undo and a retry queue that sends an action exactly once after a dropped connection, ED-47; v0.3.2: scan a label with the phone's camera and see the asset card, not found without a leak, scan timings, ED-45; the asset's photo in the web form and page, ED-46; v0.3.1: the first M3 release: the Expo app in Expo Go, connect by address or setup QR, mobile sign-in with PKCE and rotating refresh tokens, a role-aware home, ED-44; v0.2.15: a polished sign-in and two-step verification; v0.2.14: categories of accessories and consumables, deleted files leave the storage, ED-43; v0.2.13: tidy filters on the asset list; v0.2.12: model stock and receiving, M2-REG-04, ED-42). Detailed story-level status lives in [05_backlog.md](05_backlog.md); this page is the
one-screen summary._

Related pages: [PLAN-OVERVIEW.md](PLAN-OVERVIEW.md) (the whole plan, which feature comes when) · [FEATURES.md](FEATURES.md) (every feature and its state) · [API.md](API.md) (API reference) ·
[VERSION.md](VERSION.md) (version history, current 0.8.13) · [AUDIT.md](AUDIT.md) (quality and security audit record).

Legend: ✅ done · 🟡 in progress / partly done · ⏳ not started · 👤 needs the founder

## 1. Overall

| Phase                                   | Status | Notes                                                                                     |
| --------------------------------------- | ------ | ----------------------------------------------------------------------------------------- |
| Research, plan, architecture            | ✅     | `01`–`03` docs; all 30 plan decisions adopted                                             |
| Validation (desk + hands-on)            | ✅     | [04_validation_report.md](04_validation_report.md); real-customer validation happens in the M4 beta |
| Sprint 0 (scaffold, data model, design) | ✅     | Monorepo, API contract, design system, backlog                                            |
| **M1** Tenancy, sign-in, asset registry | ✅     | Accepted by the founder walk-through on 2026-11-19                                        |
| **M2** Custody, labels, import          | 🟡     | Waves 1 and 2 merged; review fixes, managed departments and location editing done (v0.2.4); wave 3 part 1 released as v0.2.5 (import backend and wizard, loaner pools, desk and dashboard, three deferred stories); location scoping for roles released as v0.2.6; isolation harness extension, performance harness, add and remove access, user guides, the ED-29 fixes and LAN access in development (ED-30) released as v0.2.7, together with the console-style dashboard and teal palette (GitHub PR #15) and the CI fix (PR #16); v0.2.8 closed the gaps found while preparing the founder walk-through (lost, found and dispose screens, bulk move, the Organisation settings page, the unlink duplicates, doc fixes) and added the import test corpus and the walk-through checklist; v0.2.9 fixed what an automated run of that checklist found (saved views, print labels for an import, five import rules, the scan box keeps focus, checklist and guide text); v0.2.10 polished the importer (Unicode text and .tsv files, IMP-10; rupee prices; uniqueness errors that name the record; row counts on Match values; "Nothing to change" on an unchanged re-import; ED-40); v0.2.11 reads the currency a price column's title names ("Price (Rs)", ED-41); v0.2.12 adds model stock and receiving (units of each model by state, a minimum per model with a low-stock alert, a delivery received by serial number; REG-04, ED-42); v0.2.13 to v0.2.15 followed founder reports (tidy asset list filters; accessory and consumable categories on screen and deleted files removed from the storage, ED-43; copy on a LAN address; a polished sign-in and two-step verification). **All M2 features are built and released.** The founder acceptance (M2-UX-01) and the real-file import trial (IMP-09) are **deferred until the founder has the hardware (USB scanner, label stock, printer) and real files** 👤: only the founder's five steps remain (17, 19, 28, 37 on a real device, wrap-up) |
| **M3** Expo mobile app                  | 🟡     | Started 2026-11-30. **0.3.1 released** (2026-12-01): the app foundation in `apps/mobile` (Expo SDK 58, runs in Expo Go), mobile sign-in with PKCE and rotating refresh tokens (phones listed and signed out with the browsers), connect to a server by address or by the setup QR of Settings > Organisation, sign-in on the phone with the 6-digit code, a role-aware home (MOB-01, AUTH-01, MOB-03, MOB-04, MOB-05; ED-44, ADR 0012); the founder's Android run of its checklist passed. **0.3.2 released** (2026-12-01): scan a label (QR, Code128, DataMatrix) with the phone's camera and see the asset card with the actions of the role, unknown, foreign and out-of-scope labels read "No asset with that label", scan timings on the Me tab (SCAN-01, SCAN-02; ED-45; no API change); with it the two fixes of the automated checklist run and CI green part 2 (B.42). The founder's phone run of its checklist passed (steps 1-17). **0.3.3 released** (2026-12-01): check-out, check-in and transfer from the card with the web's rules, photos taken or chosen on the phone, a done screen with Undo, conflicts explained, and a retry queue that keeps an action when no answer came back and sends it exactly once when the connection returns (FLOW-01, FLOW-02, FLOW-03; ED-47; no API change). The founder's phone run of its checklist (2026-12-02): steps 1-19 OK ("more or less"; issues to be reported later), the airplane-mode check-in queued and sent. **0.3.4 released** (2026-12-02): loaner quick flows (pools with counts, quick check-out by badge and scanned devices, lend next available, bulk check-in, overdue badges), the repair log (log and close with cost and photos), quick-create from an unknown scan for asset managers, the card's repairs and last check-out and check-in photos, every write through the retry queue (FLOW-04, FLOW-05, FLOW-06; ED-49, ED-50; no API change); with it the web's check-out and check-in photos (B.45). The founder's phone check is the [0.3.4 section of m3-checklist.md](acceptance/m3-checklist.md#034-checklist-loans-repairs-quick-create) 👤. **0.3.5 released** (2026-12-02): stocktake on the phone and the web (a place, a saved filter or a category snapshotted at the start; scans found / unexpected / unknown, never counted twice with several phones; Found / Missing by hand; finish with mark lost, move or ignore through the asset services; the variance CSV; STK-01, STK-02, STK-03; ED-51, ED-52, ED-53; migration 0230, two new permissions, never for the Viewer; no new app module; folded in after the founder's first stocktake: a checked-out asset found during a count reads "Checked out, found here" with the holder, Check in here, never a Move to where it is registered, Flag for review on the server, ED-54, migration 0231), with the picture clean-up (ED-48, migration 0220). The founder's check is the [0.3.5 section of m3-checklist.md](acceptance/m3-checklist.md#035-checklist-stocktake) 👤. **0.3.6 merged** (2026-12-03, release with the Expo patch updates after 16:00 UTC; Android check by the founder "more or less OK"): the app redesigned to the founder's design (`docs/design/mobile-dark-redesign`), System / Light / Dark and eight accent colours on Me, five tabs (Home, Assets, a raised Scan button, Loaners, Me) with icons and a new Assets list, Home counts and a 12-week trend from the new `GET /v1/assets/summary` (ED-55, B.49); the founder's check is the [0.3.6 section of m3-checklist.md](acceptance/m3-checklist.md#036-checklist-the-app-redesigned) 👤. **0.3.7 released in v0.5.1** (2026-12-07): web camera scanning, **Scan with camera** beside the scan panel's field, stocktake counting and the loan desk (WEB-01; ED-57, B.53; no API change); the founder's check is the [0.3.7 section of m3-checklist.md](acceptance/m3-checklist.md#037-checklist-web-camera-scanning) 👤. Then: store builds and the device test matrix (MOB-02, QA-01). Founder decisions: testing on physical phones through **Expo Go** (QR code, same Wi-Fi), no emulator; the first live deployment is the M4 Cloud beta (Cloud first, founder decision 2026-12-02, plan decision 29; this replaces "live deployment after M6") |
| **M4** Cloud beta (first real users)    | 🟡     | **Security review before real users done** (2026-12-07, released in v0.5.1, 2026-12-07; M4-SHA-04, ED-65, B.62; migration 0280): 1 High, 5 Medium and 5 Low findings fixed with tests, ASVS L2 self-assessment, threat model for the hosted beta, scans clean; an interim external test is recommended to the founder (F-29), see section 3b. **Retention role built** (2026-12-04, released in v0.5.1, 2026-12-07; M4-DB-02, ED-62, B.58; migration 0241): months past retention dropped daily, the offboarding purge of a suspended organisation and the erasure of one person on request, by the CLI as the role `app_retention`, recorded in the operator audit, see section 3b. **Sign-in on its own database role built** (2026-12-04, branch `worktree-agent-a0e98ef464314ceb7`, not merged, in 0.4.0; M4-DB-01, ED-61, B.57; migration 0240): the role every tenant query runs as can no longer read or change a password, session or token; the new role `app_identity` cannot read tenant data, see section 3b. **Full data export built** (2026-12-04, on released in v0.5.1, 2026-12-07; M4-SHA-02, ED-63, B.59; migration 0260): Settings > Data export gives an organisation-wide Administrator one zip of everything (CSV and JSON per kind of record, import files that round-trip into a new organisation, the original files), with progress, a notification and email, signed download links and deletion after 7 days, see section 3b. **First-run set-up guide merged** (2026-12-03, released in v0.5.1, 2026-12-07; M4-TOPS-03, ED-60, B.56; migration 0233): the invited owner's first sign-in opens Settings > Set-up guide (name, currency, team, import, labels; every step skippable, reachable again from Settings), activation events recorded once and shown in the operator console, see section 3b. **Switch organisation merged** (2026-12-03, released in v0.5.1, 2026-12-07; M4-TOPS-02, ED-59, B.55): one email in several organisations switches between them from the web's user menu and the phone's Me tab, see section 3b. **Operator console merged** (2026-12-03, released in v0.5.1, 2026-12-07; M4-TOPS-01, ED-58, B.54): our staff sign in separately (MFA always, CLI-only accounts), list organisations with counts only (own database role, no tenant data), create one and invite its owner, resend, suspend and reactivate, with an operator audit log, see section 3b. Re-planned 2026-12-02 (Cloud first, plan decision 29): our hosted multi-tenant service in an India region, managed Postgres with a restore drill, production configuration (HTTPS, secure cookies, real email, final domain for labels, real client IP), monitoring and alerting to the founder's phone, operator console (create an organisation, invite its owner, suspend), invite-based onboarding, Switch organisation on web and phone, DPDP and legal documents, mobile app defaulting to the Cloud address; 5-10 design partners. Story mapping in [05_backlog.md](05_backlog.md) section 5 |
| **M5** Snipe-IT importer, reports, webhooks, licences | 🟡 | **Software licences built** (2026-12-07, released as v0.5.1, 2026-12-07; M5-LIC-01..04, ED-66, B.63; migration 0300): licences with an encrypted key shown only to Administrators and Asset managers (audited), seats for people and devices that never exceed the licence, expiry and warranty alerts, screens and CSV import, see section 3c. **Snipe-IT importer built** (2026-12-08, released in v0.5.3, 2026-12-08; M5-SNIPE-01..05, ED-71, B.69; migration 0360): URL and token or a saved encrypted connection, SSRF-safe, every object type through a dry run of the import machinery, history and files optional, resume, reconciliation, re-runs without duplicates; the founder run against a real Snipe-IT is pending (M5 checklist, 0.5.2). **Reports and dashboard built** (2026-12-08, released as v0.5.3, 2026-12-08; M5-RPT-01..04, ED-72, B.70; migrations 0380, 0381): a **Reports** page with eleven reports (the ten standard ones and depreciation), filters, columns, sorting, totals per currency, CSV and XLSX export; the dashboard's **At a glance** widgets; straight-line depreciation with a **Book value** card, see section 3c. **Audit log screen built** (2026-12-08, released as v0.5.4, 2026-12-08; M5-AUD-01/02, ED-73, B.71; migration 0400): Settings > **Audit log** with filters, the before and after of each change (secrets hidden), CSV and XLSX export, and how long the organisation keeps its entries (nightly clean-up per organisation, recorded), see section 3c. **Webhooks built** (2026-12-08, released as v0.5.4, 2026-12-08; M5-HOOK-01..03, ED-74, B.72; migration 0420): Settings > **Webhooks** for Administrators, signed events with retries, auto-pause with a notification, a delivery log with replay, secret rotation with an overlap, SSRF-safe, see section 3c. **The complete API built** (2026-12-08, released as v0.5.5, 2026-12-08; M5-API-03..05, ED-76, B.74; no migration): every web action is a documented operation (CI gate), examples and a curl sample for every operation, developer docs with an error catalogue, a Postman collection, an HTML reference, a publish-ready TypeScript client, and a conformance suite over every operation, see section 3c. **API keys and rate limits built** (2026-12-08, released as v0.5.5, 2026-12-08; M5-API-01, 02, 06, ED-75, B.73; migration 0440): Settings > **API keys** for Administrators (permissions chosen per key, never more than the owner, shown once, expiry, revoke, last use), a per-organisation rate limit with `RateLimit-*` and `429`, the isolation suite extended to API keys, see section 3c. **Performance pass done** (2026-12-09, released as v0.5.6; M5-QA-01, B.76; no migration): every M5 operation measured on 2 x 50,000 assets with 5,000 licences, a year of audit log and 100,000 webhook deliveries, all within budget and now in the nightly; reports no longer fail under concurrent load in the compose stack, report exports about 3 times faster, see section 3c. Next: the founder's M5 acceptance run (M5-UX-01); then M6; shipped to the Cloud beta |
| **M6** Cloud launch                     | 🟡     | **Plans and self-service sign-up built** (2026-12-09, released as v0.6.1; M6-BILL-02, M6-BILL-04, M6-BILL-05, M6-TOPS-01, M6-TOPS-03 organisation limits; ED-77, ED-78, AUDIT B.77, B.78; migrations 0510, 0520, 0540): Free 250 / Starter 500 / Pro 2,500 / Enterprise active assets enforced on every write that adds (retired, disposed and archived never count; never reads, export, check-in), Settings > Plan and billing, the operator's Plan action with contract reminders and the Free limits after a lapse, public sign-up in two steps (the person, then Create your organisation or join an invitation) and Create an organisation in the user menu, one Free organisation per person, abuse controls and the funnel, see section 3d. **Razorpay payments built** (2026-12-10, released as v0.6.3; M6-BILL-01, the card parts of M6-BILL-03; ED-79, AUDIT B.79, migration 0560): Razorpay Checkout with server-side verification, signed webhooks, dunning with 7 days of grace, cancel, change plan without proration, invoices through Razorpay, the soft limit on paid card plans, pay first on paid sign-ups. **Delete my account built** (2026-12-10, released as v0.6.5; M6-MOBL-02 store-readiness row 2; ED-80, AUDIT B.81, migration 0580): on the web and the phone, switched off at once and erased after 7 days, cancellable from the email, the only Administrator refused, an Administrator's Delete account, the public page `/delete-account`. **Plan limits built** (2026-12-10, released as v0.6.6; M6-TOPS-03 quotas, M6-BILL-03; ED-81, AUDIT B.82, migration 0600): stored files per plan (Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement), the audit retention the plan allows with 30 days' notice before a shorter one, imports and exports at once and rows per import per plan, operator overrides, paid but unfinished sign-ups refunded after 7 days, Settings > Plan and billing redesigned. **Support console built** (2026-12-10, released as v0.6.6; M6-TOPS-04; ED-82, AUDIT B.83, migration 0620): an Administrator grants support access (1 hour, 24 hours or 7 days, read-only by default), an operator starts a support session with the authenticator code again and a reason (at most an hour, never past the grant), a separate support principal with a fixed deny-list, every request in both audit logs, the Administrators emailed. **Public website built** (2026-12-11, released as v0.6.7; M6-GTM-01 first part, F-25): `apps/site`, a static export on port 3005 with home, features, pricing, security, help (the guides), contact, privacy / terms drafts for the lawyer and the public delete-account page; name, domain and company are settings (`apps/site/site.config.ts`). **Help and support built** (2026-12-11, released as v0.6.7; M6-TOPS-06; ED-83, AUDIT B.85, migration 0660): Help and support in the web's user menu and on the phone's Me tab, Contact support stored, audited and mailed through the outbox to the support address with a confirmation (SR-... reference), the way to Settings > Support access, one support address for web, phone and API. **Operator audit log made useful** (2026-12-11, released as v0.6.7; founder request, ED-58 amendment, AUDIT B.87, migration 0680): every operator action in plain words, filters (operator, organisation, action, outcome, dates), the requests of a support session grouped into one line by the API, a details drawer like Settings > Audit log and the CSV export of the filtered list. **Operator console: find an organisation** (2026-12-11, released as v0.6.7; AUDIT B.88; no migration): search by name, slug or owner email, filters (status, plan or lapsed, payment, owner, set-up, support access, created dates), sort by the column headers, the number found and pages, all on the server and kept in the address. Still to come: Razorpay live mode (👤 live keys, the live webhook, prices F-23, GST settings), App Store / Play Store review, external pen test, hardening, docs, onboarding polish, SAML/SCIM add-on, SSO for our staff |
| **M7** v1.1 follow-ups                  | 🟡     | **Slack and Microsoft Teams alerts** (V1.1-3) built 2026-12-23, released (in 0.8.13; ED-108, AUDIT B.151, [guide 30](guides/30-slack-and-teams-alerts.md)): team alerts at once or in a morning summary, paid plans. Founder 👤: a test on a real Slack and Teams channel, native review of six languages. **The receiver's confirmation** (V1.1-6) built 2026-12-24, released (in 0.8.13; ED-109, AUDIT B.152, [guide 31](guides/31-receivers-confirmation.md)): e-mailed one-time link or on screen, every plan. Founder 👤: one run on a real phone and a real mailbox. Next: import undo, the installable web app |
| Self-hosted edition (later)             | ⏳     | Postponed 2026-12-02 (plan decision 29): built only if customers ask; the old M4 stories (Compose bundle, install/upgrade scripts, licence, signed images, Caddy image) are kept, backlog section 7a |

## 2. M1 — done ✅

Sign-in (passwords, two-step verification incl. turn off / new recovery codes, invitations, password reset,
sessions, roles and permissions), tenant isolation proven by tests (route replay, direct and through PgBouncer),
asset registry (categories with custom fields, manufacturers, models, status labels, vendors, assets with
automatic tags, search, bulk edit, archive/restore, clone), web admin, platform services (audit log, outbox,
jobs, encrypted secrets, email), CI and security scanning.

## 3. M2 — custody, labels and import 🟡

### Wave 1 — merged ✅

| Area                                                                  | Status | Stories |
| --------------------------------------------------------------------- | ------ | ------- |
| Locations tree (site › building › room), moves                        | ✅     | LOC-01, LOC-04 · LOC-02 🟡 (default location on model/category not built) |
| People (with or without login)                                        | ✅     | USR-01 · USR-02 (the link-to-login action came with USR-03, 0.2.5) |
| Check-out / check-in (condition, photos) / transfer, dispose, lost & found | ✅ | LIFE-01…05, LIFE-07 |
| Chain-of-custody history                                              | 🟡     | LIFE-06 (works; minor gaps noted in backlog) |
| USB barcode scanner + scan panel                                      | 🟡     | LIFE-08 (needs a real-scanner test 👤) |
| Files: storage, virus scanning (ClamAV), thumbnails, upload security  | ✅     | FILE-01…04, SEC-02 |
| QR / scan-code lookup                                                 | ✅     | TAG-01 |

### Wave 2 — merged ✅

| Area                                                       | Status | Stories |
| ---------------------------------------------------------- | ------ | ------- |
| Label sheets (PDF, QR + Code128, 6 templates, start position) | ✅  | TAG-02, TAG-03 |
| Accessories and consumables, low-stock alerts              | ✅     | ACC-01…04 · models with units by state and receiving came in v0.2.12 (REG-04) |
| Repair log                                                 | ✅     | MNT-01, MNT-02 |
| Notifications (in-app + email, preferences)                | ✅     | NOT-01, NOT-02 |
| Saved views (server-side, shareable), CSV export           | ✅     | REG-01, REG-02 |
| MFA policy shown up front on the Security page             | ✅     | AUTH-01 |
| Test-suite stability fix (connection pool, parallelism)    | ✅     | — |

Wave 2 verified on the merged code: API e2e 566/566 (direct and through PgBouncer), real-stack browser tests 30/30. One unidentified intermittent API test failure was seen in 1 of 5 runs under extra load; watch the first CI runs.

### Fixes after founder review (2026-11-24) ✅

| Fix                                                                                  | Status |
| ------------------------------------------------------------------------------------ | ------ |
| Dashboard: real counts (Ready, Assigned, Not deployable, Overdue) + "Needs attention" panels (overdue check-outs, low stock, open repairs); tiles link to the filtered asset list | ✅ |
| Sidebar: "Accessories and consumables" shortened to "Stock"; tooltips for truncated / collapsed items | ✅ |
| "In repair" state renamed "Not deployable" (it covers every undeployable status, e.g. Broken) | ✅ |
| Demo data: every asset labelled "In repair" now has an open repair (the Repairs page, dashboard and status labels agree); "Broken" assets have none | ✅ |
| Asset form, asset page and bulk edit say so when an asset is not deployable but has no open repair, with a "Log a repair" shortcut (never blocks); a repair logged for an asset already "In repair" takes the status over and returns it to ready when closed | ✅ |

### Founder requests (2026-11-24) ✅

| Request                                                                                  | Status |
| ---------------------------------------------------------------------------------------- | ------ |
| "Location edit for a site: an error at edit time, none later" (LOC-05, ED-16): the error was an address value over its limit (typically a country name instead of the two-letter code) that the dialog could not place on a field. Now named on its field with the fix, limits checked before saving, a "Reload latest" action after a stale save, the address kept when the type changes, address line 2 no longer dropped. The type of a location stays freely editable | ✅ |
| "Free text causes mistakes": managed departments (ORG-01, ORG-02, ED-17): Settings → Departments (create, rename, archive, merge), a department picker on people and assets (also in bulk edit), department column and filter on both lists, optional owning department on assets, existing free text migrated to departments, demo departments seeded | ✅ |

### Deferred wave-1 stories done early (0.2.5) ✅

| What | Stories |
| ---- | ------- |
| Sort the assets list by location, assignee and due date (empty values last, paging exact; ED-22) | REG-03 ✅ |
| Link and unlink a person and a login account from the person page and Settings → Users (ED-22) | USR-03 ✅ |
| Undo toast after a check-out, check-in or transfer, single and bulk (ED-23) | UX-02 ✅ |

### Wave 3 — part 1 done ✅ (v0.2.5, 2026-11-24)

| Area                                                            | Stories |
| --------------------------------------------------------------- | ------- |
| CSV / XLSX import: engine, API, wizard with dry run, Google Admin ChromeOS template, templates, saved mappings, data retention (ED-25) ✅; messy-file test corpus in CI (v0.2.8, ED-31) ✅; `.txt` / `.tsv` import files (v0.2.10, ED-40) ✅; the currency of a "Price (Rs)" column (v0.2.11, ED-41) ✅; real-file trial deferred until the founder has real files (F-09) 👤 | IMP-01…08 done, IMP-09 partial (corpus done, real-file trial deferred), IMP-10 done |
| Loaner pools: pools, desk, dashboard, quick loan and return by scanning, overdue and due-soon alerts (also by mail to borrowers without a login), loan length order and "next available" by idle time (ED-24), default return date pre-fill ✅ (ADR 0011) | LOAN-01…04, LIFE-09 done |

### Wave 3 — part 2: location scoping done ✅ (v0.2.6, 2026-11-25)

| Area | Stories |
| ---- | ------- |
| Location scoping for roles: a role assignment limited to a location subtree on Settings → Users; outside it everything looks not found (404) and lists, search, scan, counts, the loaner dashboard, exports, imports, labels and notification recipients stay inside it; org-only permissions (users, roles, keys, catalogue, departments, notification rules) are never granted by a scoped assignment; "Scoped to" in the top bar; scoped route replay over every route (ED-26, migration 0150) ✅ | M2-LOC-03 done |

### Wave 3 — part 2: test harnesses ✅ (v0.2.7, 2026-11-25)

| Area | Stories |
| ---- | ------- |
| Isolation harness extension: every tenant table and every foreign key probed across tenants from the database catalogue, named cross-tenant inserts (assignment, loan, repair, import row, pool membership, attachment), tenant-prefixed object keys and tampered file URLs refused (local and S3), every job type through the payload lint; direct and through PgBouncer. Found and fixed: attachment owners are now checked by the database (migration 0170, ED-28), and the root cause of the intermittent check-in 500 (partition DDL deadlock) ✅ | M2-SEC-01 done |
| Performance harness extension: nightly budgets for check-out, scan resolve, the 500-label PDF, a location-scoped user's list / search / lookups (ED-26) and import throughput and dry run, published as `test-results/*.json` ✅ | M2-OPS-01 done |

### Wave 3 — part 2: add and remove access ✅ (v0.2.7, 2026-11-25)

| Area | Stories |
| ---- | ------- |
| Settings → Users: "Add access" (a role for the whole organisation or limited to a location) and "Remove" per assignment, with the guards (only access, last administrator, own last administrator access) and a sign-out of the user on every change (ED-27); pending logins listed on the Users tab with a "Pending" badge and linkable; the login picker shows the email and roles under each name ✅ | M2-USR-04 done |

### Fixes found while writing the user guides (ED-29) ✅ (v0.2.7, 2026-11-25)

| Fix | Status |
| --- | ------ |
| Loaner desk: "Lend next available device" (shows the device the pool picked); a device In repair, Broken or Retired is refused when scanned, naming its status | ✅ |
| Import dry run: rows that need a new category, model, location, department or person are checked like the others (rehearsed and rolled back), so no per-row "checked at commit"; what still waits for the commit is said once | ✅ |
| Google Admin import: org unit -> department (no locations created), Disabled / Deprovisioned -> Retired | ✅ |
| People and Stock fit a 1280 px window; Assets scrolls inside its table with the tag pinned | ✅ |
| "Overdue check-outs" (dashboard, loans included) vs "Overdue loans" (loaner overview); the loan default hint explains the 7-day pool fallback | ✅ |

### Wave 3 — part 2: user guides (drafts) ✅ (v0.2.7, 2026-11-25)

| Area | Stories |
| ---- | ------- |
| Eight task-based guides for school and office administrators in `docs/guides/` (import, Google Admin, labels, loaner day, repairs, location scoping, people and logins, K-12 mapping) with 59 screenshots regenerated by `docs/guides/tools/shoot.mjs`; updated for add / remove access (ED-27) and the ED-29 fixes (next available device, refusal at scan, Google Admin departments and Retired, the dry-run summary line, the overdue labels) ✅ | DOC-01 done (drafts) |

### Console-style dashboard, teal palette, CI fix ✅ (GitHub PRs #15 and #16, released in v0.2.7)

| Change | Status |
| ------ | ------ |
| Dashboard: five tiles (All assets, Ready, Assigned, Not deployable, Overdue check-outs), "Assets by status" chart and "Utilisation" meter, the overdue check-outs as a table under "Needs attention" (with the line saying what it counts) | ✅ |
| Teal palette in the System, Light and Dark themes; theme switch in the sidebar footer (removed in 0.2.8: the top-bar Theme menu is the only theme control); tokens and design system updated | ✅ |
| CI: the dependency audit and the mock web e2e job run again (`effect` override, `picomatch` allow-list entry removed) | ✅ |
| LAN access in development: `SESSION_COOKIE_SECURE=false` (dev only, refused in production), compose passes the LAN settings (ED-30) | ✅ |
| Guide screenshots re-shot with the teal design (59) | ✅ |

### M2 close-out before the walk-through ✅ (v0.2.8, 2026-11-26)

| Change | Stories |
| ------ | ------- |
| Lost, found and dispose on screen: **Mark as lost or stolen** (closes an open check-out), **Mark as found** (where it is now), **Dispose** (reason, date, note; archived) on the asset page, **Dispose** in the bulk bar; a lost or retired status set by hand in the form or bulk edit points at these actions (ED-32) ✅ | LIFE-05 (web criteria) |
| Bulk move: **Location** in the bulk edit (`bulk-move`, with a history note; a site-limited user picks only inside its site) ✅ | LOC-02, REG-09 |
| Settings opens on **Organisation** (name, plan, currency; check-out defaults; file settings) instead of a placeholder ✅ | — |
| Unlinking no longer piles up empty records: the login's own automatic record cannot be unlinked (409), carries a **Login's own record** badge, and the unlink message says where the login went (ED-33, founder report) ✅ | USR-03 follow-up |
| **Open PDF** shows the label sheet in a new tab; the sidebar theme switch removed (top-bar Theme menu only); guide and getting-started fixes (row 8 fields, Use / Save count, Notification settings path, who runs the first Google import) ✅ | DOC-01 |
| Import test corpus in CI (17 messy files, 100,000 rows nightly; ED-31) ✅ and the founder walk-through checklist (45 steps) ✅ | IMP-09 (corpus), UX-01 (checklist) |

### Fixes from the automated walk-through run ✅ (v0.2.9, 2026-11-26)

An automated run of the 45-step checklist on 0.2.8 (33 OK, 12 Not OK) found eight app bugs and seven checklist or guide
errors; all are fixed.

| Change | Stories |
| ------ | ------- |
| Saved views: **Clear all filters** returns to **All assets**, choosing a view always applies it, "(changed)" when its filters were edited ✅ | REG-01 |
| **Print labels for the new assets** opens the label window for exactly the assets the import created (asset filter `import_job_id`, ED-38) ✅ | IMP-08, TAG-03 |
| Import: an unknown person is a row error as documented (ED-34); a new tag with a taken serial is `serial-taken` (founder decision, ED-35); a "TOTAL ITEMS" footer is a skipped summary row (ED-36); the value step and the dry run resolve names by the same rules, with **Needs a decision** (ED-37); whole-phrase column suggestions; every row-problem code in words ✅ | IMP-03, IMP-04, IMP-09 |
| Scanning: after a scan the cursor stays in the scan box for the next label, the asset is announced (founder decision, ED-39) ✅ | LIFE-08, TAG-04 |
| Checklist steps 6, 12, 17, 20, 24, 27, 28, 39, 40, 41, 43 and exit item 8, guides 1, 2, 3, 4 and 6 corrected; one guide picture re-shot ✅ | UX-01, DOC-01 |

### Import polish before the real-file trial ✅ (v0.2.10, 2026-11-27)

| Change | Stories |
| ------ | ------- |
| Excel's **Unicode Text (.txt)** and `.tsv` files are uploaded and imported under their own name (import files only; stored as CSV, sniffed as strictly as before; ADR 0006 amended) ✅ | IMP-10 |
| Prices such as `Rs.44000/-`, `Rs 44,000/-`, `INR 44000` and `₹1,14,900.00` are numbers (INR) ✅ | IMP-03 |
| Uniqueness errors name the field and the record ("Asset tag CHR-00001 is already used by another asset.") in import rows and in the API ✅ | IMP-04 |
| **Match values**: **Needs a decision** says how many rows fail and in which category; a long reason wraps in its column, two lines with **Show the whole reason** ✅ | IMP-03, IMP-08 |
| A re-import where every row matches says **Nothing to change: every row matches what is already there.** (neutral) instead of the amber "No row can be imported" ✅ | IMP-08 |

### The currency of a price column ✅ (v0.2.11, 2026-11-27)

| Change | Stories |
| ------ | ------- |
| A price column whose title names a currency ("Price (Rs)", "Cost in INR", "Cost (USD)", "Amount $", "€") gives it to its plain numbers; the order is cell, Currency column, wizard, title, organisation (ED-41) ✅ | IMP-03 |
| **Match your columns** shows "Currency: INR (from the column name "Price (Rs)")" beside the Purchase cost match, with a picker (another currency, or the organisation's) kept in the mapping and saved mappings ✅ | IMP-03, IMP-08 |
| The dry run says once when the prices are not in the organisation's currency ("They are stored in INR."); nothing is converted ✅ | IMP-04, IMP-08 |

### Model stock and receiving ✅ (v0.2.12, 2026-11-30)

| Change | Stories |
| ------ | ------- |
| **Stock**, tab **Models**: every model with Total, In stock, Assigned, Not deployable, Lost and Archived, each number opening the asset list with that filter; a model page; a site-limited user counts only its site's units (one grouped count over a new index, p95 under 95 ms on 2 x 50,000 assets; ED-42, migration 0190) ✅ | REG-04 |
| **Minimum in stock** per model (Settings > Models, **Edit minimum**): **Low stock** badge, low models first on the dashboard, the notification **Low model stock** once per crossing to the people who add assets for the whole organisation ✅ | REG-04 |
| **Receive units**: a delivery of one model by serial number (one per line, scanner-friendly, up to 500), checked as you type, every unit or none, then **Print labels for these assets** and **View assets** ✅ | REG-04 |
| Guide 9 [Receive stock](guides/09-receive-stock.md) (draft) with its nine screenshots ✅ | DOC-01 |

### Tidy filters on the asset list ✅ (v0.2.13, 2026-11-30)

| Change | Stories |
| ------ | ------- |
| The filters of the asset list are a grid of equal columns that follows the width of the list (1 on a phone, up to 6 on a wide screen), every label and box in line; **Overdue only** and **Include sublocations** on one line under the grid; a chosen custom field's value in its own box; nothing else changed (founder report, AUDIT B.37) ✅ | REG-01 |
| The four guide 6 pictures that show the asset list re-shot with the new filters ✅ | DOC-01 |

### Categories of accessories and consumables; deleted files leave the storage ✅ (v0.2.14, 2026-11-30)

| Change | Stories |
| ------ | ------- |
| **Settings > Categories** shows every kind: Kind on create, a Kind column and filter, archive with the usage of that kind, **Restore** of an archived category (`POST /v1/categories/{id}/restore`); **New category** in the accessory and consumable form; asset pickers stay asset-only (founder report, ED-43) ✅ | ACC-05 |
| A deleted file's stored object and thumbnail are removed right after the delete by the job `attachment.purge` (idempotent, retried, tenant-safe); the sweep removes files deleted earlier (migration 0200, ED-43, ADR 0006 amended) ✅ | FILE-05 |
| Walk-through step 21b and a line in step 14; a paragraph in guide 9 ✅ | DOC-01 |

### A polished sign-in and two-step verification ✅ (v0.2.15, 2026-11-30)

| Change | Stories |
| ------ | ------- |
| Every screen before sign-in in one frame: the product's mark and name above a card centred on a soft teal background (light and dark), one card width, a heading on one line, the secondary links as a centred row under a divider; **Forgot password?** on the Password line and the cursor in **Email** on load (founder request, AUDIT B.39) ✅ | WEB-03 |
| **Two-step verification** shows the account signing in with **Not you?**; a large centred code field that sends a complete 6-digit code by itself, once (pasted spaces and dashes dropped), **Verify** kept; web only, no sign-in logic changed ✅ | WEB-03 |
| Walk-through "Changes in 0.2.15" ✅ | DOC-01 |

### Next: the founder's part of M2 (deferred until the hardware and real files are there) 👤

**Deferred until the founder has the hardware (USB scanner, label stock, printer) and real files.** All M2 features are
built and released (0.2.12; 0.2.13 tidied the asset list filters; 0.2.14 added accessory and consumable categories on screen and removes deleted files from the storage; 0.2.15 polished the sign-in screens). What remains is the founder's own part: the real-file import trial of IMP-09 (the anonymised
spreadsheet and Google Admin export, F-09) and the founder acceptance walk-through M2-UX-01 with the checklist
[acceptance/m2-walkthrough.md](acceptance/m2-walkthrough.md), where only five steps are left: **17** (USB scanner), **19**
(real label stock and printer), **28** (real files and the 30-minute target), **37** on a real second device, and the
**wrap-up**. Every other step was run through the UI by the automated runs (AUDIT B.33, B.34, B.35).

## 3a. M3 — Expo mobile app 🟡

### v0.3.1 — the app on the phone, the mobile sign-in ✅ (2026-12-01)

- **App** (`apps/mobile`, Expo SDK 58, React Native 0.88, expo-router): runs in **Expo Go** (only libraries Expo Go
  bundles; checked in CI); light and dark from the web's design tokens; a small component kit; tabs Home, Scan
  (placeholder for 0.3.2) and Me. Guide: [10. Try the mobile app on your phone](guides/10-mobile-app-testing.md).
- **Connect**: a server address (HTTPS, or `http://` in Expo Go for the LAN stack) or the **setup QR** of Settings >
  Organisation > **Connect the mobile app**; the app checks `/v1/health` and the new `/v1/capabilities` first.
  **Replaced in 0.6.1** (plan decision 32): the app has the Cloud address built in and opens on Sign in
  (`EXPO_PUBLIC_API_URL` in `apps/mobile/.env` for Expo Go); the web card and the setup QR are gone.
- **Sign in on the phone**: email and password, the organisation when there are several, the 6-digit code (sent by
  itself) or a recovery code; tokens only in the phone's secure storage; automatic refresh; sign-out and a sign-out from
  the web wipe the phone's sign-in.
- **API** (M3-AUTH-01): authorization code + PKCE (S256 only), 15-minute bearer tokens, rotating refresh tokens whose
  reuse signs the phone out, phones in the **Signed-in devices** lists (user and administrator), every route works with
  the bearer token exactly as with the cookie (route replay and scoped replay run with both); migration 0210.
- **CI**: new job **Mobile app (Expo)** in the CI gate (typecheck, lint, unit tests, one React, Expo Go check, export).
- Deferred: biometric unlock (MDM pre-set server address dropped in 0.6.1: the address is built in) (need a development build), EAS store builds (M3-MOB-02,
  founder accounts F-06 to F-08).
- 👤 Founder: run the [0.3.1 phone checklist](acceptance/m3-checklist.md) on an iPhone and an Android phone with Expo Go
  (Android done 2026-12-01).

### v0.3.2 — scan a label, see the asset ✅ (2026-12-01)

- **Scan tab** (MOB-02, M3-SCAN-01): the camera full screen with a frame, **Light** (torch), a vibration on each result,
  the **Last:** line, **Continuous scan**, **Enter tag manually**; QR (the label URL, any server address), Code128 (the
  tag), DataMatrix, Code39, EAN-13; the same label in view opens the card once (2 s repeat window); camera permission
  asked with an explanation, **Open settings** when it is turned off. Runs in Expo Go (`expo-camera`, `expo-haptics`).
- **Asset card** (MOB-03, M3-SCAN-02): picture, tag, name, status, holder and due date with **Overdue**, location path,
  model with maker, category, serial; the actions the server allows this user now (**Check out**, **Check in**,
  **Transfer**: coming in 0.3.3; **Log a repair**: 0.3.4), none active yet, none for a Viewer; pull to refresh; back to
  the scanner. Home's **Recently changed** open the card too.
- **No leak**: unknown codes, other organisations' labels and assets outside the user's locations all read **No asset
  with that label** (tested live with a location-scoped technician and a Globex label).
- **Scan timings** (M3-SCAN-01): read-to-card times of the last scans and their median on the **Me** tab, in memory only
  (ED-45), for the beta comparison (M3-QA-04).
- **No API change**: the card is built from `scan/resolve`, the asset with `expand`, locations, the maker and the
  picture's signed thumbnail; the scan-code parser is shared by the web and the app (`packages/schemas`).
- **The asset's photo in the web** (ED-46): a **Photo** field in the asset form (new and edit: add, replace, remove; the
  file is virus-scanned before it is used) and the photo at the top of the asset page (click for the full picture);
  the API takes only a clean picture of that asset, and the purge job never removes a file that is still a picture.
- Also released here: the Viewer's home without Stocktake, an open app noticing a sign-in ended on the web, CI green
  part 2 (B.42).
- 👤 Founder: run the [0.3.2 phone checklist](acceptance/m3-checklist.md#032-checklist-scan-a-label) with printed labels
  (plain paper is fine) or a label on the PC screen. Done 2026-12-01: steps 1-17 OK.

### v0.3.3 — check out, check in, transfer from the phone ✅ (2026-12-01)

- **Card actions** (M3-FLOW-01): the card's **Check in**, **Check out** and **Transfer** (the server's allowed actions;
  none for a Viewer) open a sheet; Home's **Check out**, **Check in** and **Transfer** open the scanner first.
- **Check out** (MOB-04): to a person (search, **Recent** people), a location or another asset; expected return
  pre-filled from Settings > Organisation with **Tomorrow / In a week / In a month / No date**; notes; photos.
  **Check in** (MOB-05): condition (Good, Fair, Poor, Damaged; Poor and Damaged point to the repair log, on the phone in
  0.3.4), status after, location now, notes, photos. **Transfer**: one step to a new holder.
- **Done screen**: the result, **Undo** for 10 seconds (as on the web), **Scan next**, **Done**.
- **Conflicts**: "already checked out to …" (409) and "this asset was changed" (412) reload the asset and say what
  changed; refusals (403, 404, 422) are shown, never queued.
- **Photos** (M3-FLOW-02): camera or gallery, downscaled on the phone (1600 px, JPEG), uploaded with progress, the virus
  scan shown; a photo that cannot be sent never blocks the action.
- **Retry queue** (M3-FLOW-03, MOB-10): an action with no answer (no connection, dropped, timed out) is kept on the phone
  and sent again with the same key when the connection returns, when the app comes back, or on **Retry now**; banner
  "1 action waiting to send", a queue list with **Discard**; wiped on sign-out. Proven live: the connection killed after
  the API applied a check-out, and the app killed during the replay, each end with exactly one check-out.
- **No API change**; Expo Go only (new modules expo-file-system, expo-image-picker, expo-image-manipulator, expo-network,
  all bundled in Expo Go).
- Founder's phone run of the [0.3.3 checklist](acceptance/m3-checklist.md#033-checklist-check-out-check-in-transfer)
  (2026-12-02): steps 1-19 OK ("more or less"; issues to be reported later); the airplane-mode check-in was queued and
  sent.

### v0.3.4 — loans, repairs and quick-create on the phone ✅ (2026-12-02)

- **Loaner pool** (M3-FLOW-04, MOB-07, ED-49): Home's **Loaner pool** lists the pools with **Available / On loan /
  Overdue**. **Quick check-out**: the borrower by scanning their badge (badge number or email) or by search; the due date
  from the pool with **Tomorrow / In a week / Pool default**; devices scanned one after another, each lent at once and
  listed with its result; In repair / Broken refused by status; the desk's words for "not in this pool", "already out",
  "the most devices this pool allows". **Lend next available device**. **Bulk check-in** by scanning, late returns say how
  late. **Out now** with **Overdue** badges and **Check in**.
- **Repair log** (M3-FLOW-05, MOB-08): **Log a repair** from the card or Home's **Repairs**: date, what happened, cost in
  the organisation's currency, the in-repair status, photos; **Close repair** with the final cost and the status after;
  a damaged check-in leads to **Log a repair**. The card lists the repairs and shows the last check-out and check-in
  photos.
- **Quick-create** (M3-FLOW-06, MOB-09, ED-50): for asset managers and administrators, an unknown scanned code offers
  **Create asset** (tag, serial or neither; category, model, location, name, a photo set as the picture after the
  create). An Asset Tracker QR label is never adopted.
- **Retry queue** now carries loans, returns, repairs and new assets with the 0.3.3 guarantees; proven live: a loan whose
  answer the connection lost is sent again and exists once.
- **Web** (merged before, listed under 0.3.4): check-out and check-in photos as thumbnails under the History event and in
  a read-only **Check-out and check-in photos** section on the Attachments tab (founder report; AUDIT B.45).
- **No API change**; Expo Go only (no new module). AUDIT B.46.
- 👤 Founder: run the [0.3.4 phone checklist](acceptance/m3-checklist.md#034-checklist-loans-repairs-quick-create),
  including airplane mode during a loan.
- Automated run of the 0.3.4 checklist (2026-12-03, on the 0.3.6 code; [run file](acceptance/m3-checklist-run-2026-12-03.md),
  AUDIT B.50): steps 1-6 and 8-17 OK through the real app on a fresh stack (airplane mode by a proxy, real photos, the
  web with Chrome); step 7 Not OK (the open pool's Overdue badge keeps its old count after a return); checklist text
  corrected (the demo pool lends 2 per borrower). Founder on the phone (2026-12-03): steps 18-20 (dark mode, larger
  text, TalkBack) OK. **0.3.4 done on Android** (founder, 2026-12-03); 👤 an iPhone run is still open.
- The run's three phone-UI findings are fixed (released in v0.3.6; AUDIT B.51): the loan
  desk's badges follow loans and returns (step 7), offline a scanned QR label reads "the scanned label" or its tag
  instead of its long code (0.3.4 step 8, 0.3.5 step 9), and the scanner drops its old answer after **Create asset**
  or **Cancel** (steps 13-14).

### v0.3.5 — stocktake ✅ (2026-12-02)

- **Stocktake on the phone** (M3-STK-02, MOB-06, ED-52): Home's **Stocktake** (Technician, Asset manager, Auditor,
  Administrator; never a Viewer) lists the stocktakes and starts one of a place (with or without the rooms below) or a
  saved filter. The counting screen: "34 of 55 found", counters, a scanner strip that keeps reading with a vibration per
  answer (Found, Already counted, Unexpected, Unknown), the not-counted list with **Found** / **Missing**; an unexpected
  asset offers **Move**, **Ignore** or **Flag for review**; **Finish** with **Mark the N missing as lost**, **Keep
  open**, **Cancel**. Every scan goes through the retry queue in order (a scan in airplane mode is counted once later);
  the open stocktake reopens after the app is killed.
- **Stocktake on the web** (M3-STK-03, WEB-18, ED-53): **Stocktakes** in the sidebar; new by place, saved filter or
  category; live counts; scan or type to confirm (USB scanner anywhere on the page); tabs incl. **Misplaced** and
  **Needs attention**; per-item and bulk choices; **Finish stocktake...** with defaults, overrides and what failed;
  **Cancel**; **Export variance (CSV)**. Without asset editing (an Auditor) Mark lost and Move are off.
- **Backend** (M3-STK-01, ED-51): migration 0230 (`stocktake`, `stocktake_item`), 9 operations, `stocktake:read` /
  `stocktake:manage` for the Asset manager, Technician and Auditor. Several people can scan one stocktake: a second scan
  never counts twice. Finishing changes assets through the same services as the asset pages (history and audit with the
  stocktake's name); a change that fails is reported and the others apply. A site-limited user counts only their site.
  Performance (`PERF=1`): a 2,000-asset start in 101 ms, 200 scans p95 27 ms, completing 1,800 missing in 1.0 s.
- **Checked out, found here** (ED-54, migration 0231; founder report on the first stocktake "Lab 1 and below": 14
  assets checked out to people, registered in Lab 1, were Unexpected with "Move to Lab 1"): such an asset now says who
  holds it and when it is due (or Overdue); **Check in here** (a real check-in at the counted place, needing
  `asset:checkin`), **Ignore** or **Flag for review**; Move is never offered or done for an asset registered at the
  counted place or below it. Read from the asset's open check-out when shown, so stocktakes already counted show it
  without scanning again. **Flag for review** is stored on the server, set and cleared from the phone or the web
  (**Flagged** tab). Web tab **Checked out, found here**; 10 stocktake operations.
- **Fixed on the way**: scans of unknown codes used a second database connection each for the miss limit; with many
  people scanning at once the pool ran dry. The count is now kept inside the scan's own transaction.
- **Also released here** (merged before as "Unreleased (in 0.3.5)"): a picked but unsaved photo no longer stays behind.
  Founder report: picking a picture in the asset edit form and leaving without Save left the upload under the asset's
  Attachments (two copies of `batman-profile.jpg`). Now a pick replaced before Save is deleted at once, Cancel, leaving
  the form or closing the tab deletes every unsaved pick, and the server deletes any such upload the browser could not
  after 24 h (uploads of the Photo field are marked; nothing else is touched). Migration 0220, optional `purpose` on
  `POST /v1/attachments`, ED-48, AUDIT B.47.
  - 👤 Founder: the two old copies were uploaded before the marker existed and are not deleted automatically; delete
    them on the asset's **Attachments** tab.
- **No new app module**: the app still runs in Expo Go.
- Verification: AUDIT B.48.
- 👤 Founder: run the [0.3.5 phone checklist](acceptance/m3-checklist.md#035-checklist-stocktake) on a room (two phones,
  airplane mode, a restart of Expo Go), then finish it on the web and look at the CSV; [guide 11](guides/11-stocktake.md)
  explains each screen. Step 4a checks your "Test" stocktake: its 14 checked-out items show as **Checked out, found
  here** once 0.3.5 is deployed on your stack.
- Automated run of the 0.3.5 checklist (2026-12-03, on the 0.3.6 code; [run file](acceptance/m3-checklist-run-2026-12-03.md),
  AUDIT B.50): steps 1-13 and 4a OK through the real app with a second phone (the app's code), a scan saved offline and
  counted once, the app restarted, the web steps and the CSV with Chrome; checklist text corrected (counts at step 7,
  the tenth label again offline, the summary). Founder on the phone (2026-12-03): steps 14-16 (dark mode, larger text,
  TalkBack) OK. **0.3.5 done on Android** (founder, 2026-12-03); 👤 an iPhone run is still open.

### v0.3.6 — the app redesigned ✅ (2026-12-04)

- **Design**: the founder's dark redesign, added 2026-12-02 in
  [docs/design/mobile-dark-redesign](design/mobile-dark-redesign/README.md) (12 screens and a component sheet).
  Decision ED-55; verification [AUDIT.md](AUDIT.md) B.49.
- **Built**:
  - every screen in the new look, including the screens the design does not show (stocktake, quick create, setup
    QR, repair); wording, permissions and behaviour unchanged;
  - **Appearance** on Me: Theme System (default), Light or Dark, and an accent colour (Violet-pink, the default, Teal,
    Blue, Orange, Green; Rose, Purple, Graphite since 2026-12-03), applied at once and remembered on the phone; a
    matching light version of the design; WCAG AA checked for both schemes and every accent (status colours never
    change);
  - five tabs: **Home**, **Assets** (search, status chips, paging, pull to refresh), a raised **Scan** button,
    **Loaners** (for `loaner:checkout`), **Me**, with Feather icons; Inter and JetBrains Mono bundled;
  - Home: the assets in scope on a highlight card with a 12-week trend line, and Available / On loan / Overdue / In
    repair, from the new `GET /v1/assets/summary` (each count equals the total of an asset-list filter, so it matches
    the web); offline the last known counts or dashes;
  - the web's look does not change (the phone's palette is a separate token namespace).
- Founder's phone check of the [0.3.6 section of m3-checklist.md](acceptance/m3-checklist.md#036-checklist-the-app-redesigned)
  (2026-12-03, Android): "more or less OK"; issues or design changes to be reported later. 👤 An iPhone run is still
  open.
- **Update required and store readiness** (released in v0.3.6; ED-56, AUDIT B.52):
  - the app sends its version with every request; when the server needs a newer one (`MOBILE_MIN_APP_VERSION`) a
    full-screen **Update required** appears (the queue is kept and sent after the update), and a dismissable "A newer
    version is available" on Home (`MOBILE_LATEST_APP_VERSION`); the API refuses an older app with `426
    app-update-required`; the web is never checked (M3-QA-03, minimum-version part);
  - [store-readiness.md](engineering/store-readiness.md) (M3-QA-02): 24 App Store / Play rules with status, evidence
    and owner (6 OK, 7 fixed now, 12 founder tasks, 2 at M6); fixed in the app: permission texts, unused Android
    permissions removed, the encryption answer, Me > About with Privacy policy and Help and support links;
  - 👤 Founder: steps 18-21 of the 0.3.6 checklist (Update required on the phone by setting the variable on the stack);
    the founder's store list in store-readiness.md section 4 (F-11, F-15, F-24, F-27, F-30).
- **Founder's change request 2026-12-03, done** (released in v0.3.6; ED-55 note,
  AUDIT B.49): eight accent colours (Rose, Purple and Graphite added) as a 4 x 2 grid of equal tiles; a splash screen
  and an in-app launch screen with a **placeholder** app mark, icon and adaptive icon (replaced by the brand, F-15).
  👤 Founder: steps 22-24 of the 0.3.6 checklist (restart Metro with `npx expo start -c` first).
- **Released 2026-12-04 as v0.3.6** (tag on branch `release-0.3.6`, merged into `main`) with the four Expo patch
  updates (expo 58.1.1, expo-router 58.0.34, @expo/metro-runtime 58.0.18, expo-file-system 58.0.16), installed
  after pnpm's one-day minimum release age with no exception.

### 0.3.7 — web camera scanning ✅ (released in v0.5.1, 2026-12-07)

- **Web camera scanning** (M3-WEB-01, Should; ED-57, AUDIT B.53; no API change):
  - **Scan with camera** beside the scan panel's field (also from a phone or tablet browser), stocktake counting and
    the loan desk; the laptop webcam or the device camera reads QR, Code128, DataMatrix, Code39 and EAN-13, and the
    code goes where a typed or USB-scanned code goes;
  - the browser's own `BarcodeDetector` (Chrome / Edge on Android and Mac), else the ZXing WebAssembly decoder
    (iOS Safari, Firefox, Chrome on Windows), downloaded only when the camera first opens and served by the app;
  - one read in the panel's Open mode, continuous counting elsewhere (a label held in view counts once, 2 s, as on the
    phone); torch and camera switcher where they exist; plain messages for an insecure address (a phone browser on
    the LAN `http://` address cannot use the camera: use the app, https, or localhost), blocked access, no camera;
  - **Scan timings** in the camera window (memory only, never sent) for the native-vs-web comparison (M3-QA-04).
- 👤 Founder: the [0.3.7 section of m3-checklist.md](acceptance/m3-checklist.md#037-checklist-web-camera-scanning)
  (laptop webcam on `http://localhost:3001`, a printed label, permission denied then allowed, stocktake counting, the
  timings; an iPhone and an Android browser over https when one is available).
- **M3 remaining:** store builds (M3-MOB-02, needs F-06 / F-07 / F-08 / F-30), the device test matrix (M3-QA-01),
  the founder's field acceptance (M3-QA-04); EAS Update decided (2026-12-23, ED-107: unsigned, free plan), built with the store builds. Web camera scanning is
  built (above), its real-device check is open.

## 3b. M4 — Cloud beta 🟡

Started 2026-12-03 (Cloud first, plan decision 29). Its entries are in the 0.4.0 section (released with v0.5.1) of
[VERSION.md](VERSION.md) as the M4 branches land.

### Safe database upgrades (migration classifier) ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-REL-03, the Cloud part. Decision ED-64; verification [AUDIT.md](AUDIT.md) B.61; developer guide
  "Writing migrations: expand and contract"; [engineering/ci.md](engineering/ci.md) section 7.
- **Built:** a CI step that classifies every new migration (after 0260) as expand, contract, data or unknown and fails
  a contract step that is not marked and verified against the release tags; a nightly upgrade test (the previous
  release against the new schema: sign in, list, check out and in). No app change, no migration.
- **Found:** migration 0240 (0.4.0) is a contract step: the 0.3.6 code cannot sign in against the 0.4.0 schema, so
  0.4.0 cannot be rolled out over a running 0.3.6 without a sign-in outage (accepted: 0.4.0 is the first Cloud deploy).
- **Not built:** the Self-hosted parts (backup prompt, rollback by digest, N-2 direct upgrades), section 7a.

### Security review before real users ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-SHA-04. Decision ED-65; verification [AUDIT.md](AUDIT.md) B.62; migration 0280; report and ASVS L2
  self-assessment [engineering/security-review-2026-12.md](engineering/security-review-2026-12.md); threat model
  section 8a (the hosted Cloud beta).
- **Done:** a manual attack review of the whole repository by four fresh reviewers, every finding reproduced with a
  failing test and fixed: 1 High (an administrator could take over a login of another organisation by changing an
  email and switching), 5 Medium (data export by API key, phone links re-pointing the app, no anti-framing for the
  web, two import denial-of-service paths), 5 Low; 3 Low deferred; scans clean (no high or critical advisory, no secret in the history
  or the image, 0 fixable HIGH/CRITICAL in the image).
- **Not done here:** the Cloud stack itself (TLS, trusted proxy, secrets manager, backups, alerting, the edge headers
  in CloudFront) is M4-CLD-01/02; three Low items deferred (SR-12, SR-13, SR-16; SR-16 done 2026-12-17, ED-92).
- 👤 Founder: F-29, an interim external test before the first partner's data (**recommended**, section 6 of the
  report); pin GitHub Actions by SHA (SR-14); dev compose ports on 127.0.0.1 (SR-15); `SCAN_REQUIRED=true` and the
  real `WEB_BASE_URL` in the Cloud configuration (SR-17).

### Retention, offboarding and erasure ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-DB-02 (after ED-06; serves M4-CLD-03). Decision ED-62; verification [AUDIT.md](AUDIT.md) B.58; migration
  0241; runbook [engineering/database-roles.md](engineering/database-roles.md) section 4.
- **Built:**
  - a fifth database role, `app_retention`, with its own pool and `RETENTION_DATABASE_URL` (the scheduler only): it
    deletes but never inserts, and it owns the monthly partitions of the audit log and the asset history, so it alone
    drops them; `app_user` still cannot delete or drop either (tested);
  - the daily partition job drops the months past `AUDIT_LOG_RETENTION_MONTHS` (36) and
    `ASSET_HISTORY_RETENTION_MONTHS` (84);
  - `cli tenant:purge`: everything of one **suspended** organisation (files, rows, sign-ins, directory entry), the
    slug typed again; tested with two organisations (the other one unchanged, row for row);
  - `cli person:erase`: one person's sign-ins and personal data deleted, the person and login anonymised, the history
    and audit log kept; the last administrator refused; every other person unchanged;
  - every purge, erasure and drop recorded in the operator audit (the console's Audit log), in the same transaction.
- **Not built:** an operator-console button for the purge (follow-up; the console suspends, the terminal purges).
- 👤 Founder: the retention steps of the
  [0.4.0 database roles and retention section of m4-checklist.md](acceptance/m4-checklist.md#040-checklist-database-roles-and-retention).

### Sign-in on its own database role ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-DB-01 (closes ED-05). Decision ED-61; verification [AUDIT.md](AUDIT.md) B.57; migration 0240; runbook
  [engineering/database-roles.md](engineering/database-roles.md).
- **Built:**
  - a fourth database role, `app_identity`, with its own PgBouncer pool and `IDENTITY_DATABASE_URL` (the api only),
    holds the sign-in tables (passwords, sessions, phone tokens, two-step verification, reset and invitation links,
    API-key lookups, sign-in throttling); it cannot read any tenant table;
  - the tenant role `app_user` keeps only the list of organisations: `permission denied` on `identity.credential`,
    `identity.session` and every other sign-in table (tested direct and through PgBouncer); the role audit checks both
    roles exactly;
  - sign-in, sessions, the phone, two-step verification, password reset, invitations, Switch organisation and the
    operator console unchanged for people (the full API suite, both ways).
- 👤 Founder: `docker compose up -d --build`, then the
  [0.4.0 database roles section of m4-checklist.md](acceptance/m4-checklist.md#040-checklist-database-roles-and-retention).
### Full data export ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-SHA-02. Decision ED-63; verification [AUDIT.md](AUDIT.md) B.59; migration 0260; user guide
  [13](guides/13-export-all-your-data.md).
- **Built:**
  - web: **Settings > Data export** (organisation-wide Administrators only, `organisation:manage`): what is in the file
    and what never is, **Export all data**, the progress, the history with **Download**; a notification and an email
    when the file is ready;
  - the archive: `README.md`, `manifest.json`, `data/<entity>.csv` and `data.json` for 36 kinds of record (the audit
    log of the last 365 days), `import/` files for locations, departments, people and assets that import into a new
    organisation and export again identically (tested), `files/` with the originals; no secrets and never another
    organisation's rows (tested); every table of the database classified as exported or not, with a reason (tested);
  - built by a worker job that reads under RLS page by page and streams the zip to disk (10,000 assets: about 2 s,
    2.9 MB); a two-minute signed link per download, audited; deleted after 7 days (`DATA_EXPORT_RETENTION_DAYS`);
  - API: `POST /v1/data-exports`, `GET /v1/data-exports`, `GET /v1/data-exports/{id}`,
    `POST /v1/data-exports/{id}/download`.
- 👤 Founder: the [0.4.0 data export section of m4-checklist.md](acceptance/m4-checklist.md#040-checklist-data-export)
  on the local stack (the ready mail in Mailpit at http://localhost:8025).

### First-run set-up guide ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-TOPS-03. Decision ED-60; verification [AUDIT.md](AUDIT.md) B.56; migration 0233; user guide
  [12](guides/12-set-up-your-organisation.md).
- **Built:**
  - web: **Settings > Set-up guide** with five steps (organisation name, currency, invite your team, import your
    spreadsheet, print your first labels), each one skippable and done in any order; the first sign-in of an invited
    owner lands there; a **Finish setting up** card on the dashboard while the guide is open, with Hide; Settings opens
    it again at any time; organisation-wide Administrators only (new permission `organisation:manage`);
  - Settings > Organisation: the Administrator changes the name and currency;
  - activation events (first asset, 100 assets, first label sheet; guide started, completed, hidden) recorded once per
    organisation and shown in the operator console's **Activation** column;
  - API: `GET /v1/onboarding`, `POST /v1/onboarding/start|dismiss`, `PUT /v1/onboarding/steps/{step}`,
    `GET/PUT /v1/settings/organisation`.
- 👤 Founder: the [0.4.0 first-run set-up section of m4-checklist.md](acceptance/m4-checklist.md#040-checklist-first-run-set-up)
  on the local stack (create an organisation in the operator console, accept the invitation from Mailpit, walk the
  guide).

### Switch organisation ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-TOPS-02. Decision ED-59; verification [AUDIT.md](AUDIT.md) B.55. No migration; the app still runs in
  Expo Go (no new module).
- **Built**:
  - web: **Switch organisation** in the user menu, only when the email has sign-ins in two or more organisations (the
    menu also names the current organisation); a dialog with only the other organisations and, when that sign-in has
    two-step verification, its own code; after the switch the browser forgets what it kept of the previous
    organisation, its other tabs reload and the app starts again at the dashboard;
  - phone: **Switch** on the Me tab's Organisation row (same rules); refused while the retry queue holds anything
    ("N actions are waiting to be sent", Open the queue); after the switch the phone clears what it held in memory,
    reopens the queue and the stocktake memory for the new sign-in and lands on Home; the queue's requests can never
    go out with another organisation's token;
  - API: `GET /v1/auth/organisations`, `POST /v1/auth/switch`, `POST /v1/auth/mobile/switch`; no password, the target
    sign-in's own TOTP or recovery code; only active logins the person took up, active users and organisations (404
    otherwise); the old sign-in ends; audited in both organisations and once in the control-plane security log.
- 👤 Founder: the [0.4.0 switch organisation section of m4-checklist.md](acceptance/m4-checklist.md#040-checklist-switch-organisation)
  on the local stack and on the phone in Expo Go.

### Operator console ✅ (released in v0.5.1, 2026-12-07)

- **Story:** M4-TOPS-01. Decision ED-58; verification [AUDIT.md](AUDIT.md) B.54; runbook
  [engineering/operator-console.md](engineering/operator-console.md).
- **Built:**
  - a separate operator sign-in at `/operator` (email, password and the authenticator code every time; 15 minutes
    idle, 4 hours at most), never a tenant login; operator accounts only from the CLI (`operator:create`);
  - the organisation list (plan Beta, status, active assets, users, first owner, creation date, search), counts only:
    the console runs as its own database role `app_operator` that cannot read tenant data (tested);
  - New organisation (the tenant bootstrap and the owner's invitation mail), Resend invitation, Suspend and Reactivate
    with a confirmation (a suspended organisation's sign-ins, requests and jobs are refused, its data kept; tested);
  - the operator audit log (every action and sign-in attempt: operator, action, organisation, time, IP).
- 👤 Founder: create your operator account with the CLI and run the
  [0.4.0 operator console section of m4-checklist.md](acceptance/m4-checklist.md#040-checklist-operator-console) on the local stack.
### Fixes after the founder's first look ✅ (2026-12-03, released in v0.5.1, 2026-12-07)

- **Operator sign-in "Something went wrong on our side"**: the founder's PgBouncer had been running since before the
  `app_operator` role was added to its user list, so the api's operator pool was refused (`SASL authentication
  failed`). Fixed for good: a one-shot `pgbouncer-reload` re-reads PgBouncer's config and user list on every
  `docker compose up` and the api waits for it; the runbook's troubleshooting table names the symptom. 👤 Founder:
  `docker compose up -d --build` (or `docker compose restart pgbouncer`), then sign in with a new code.
- **"Plan: free" on Settings > Organisation vs "Beta" in the operator console**: `GET /v1/auth/me` now takes the plan
  from the entitlements, so both say **Beta** until billing (M6).
- **Switch organisation not offered**: not a bug. The founder's stack has no email with logins in two organisations;
  the m4-checklist set-up (invite `technician@acme.example` into Globex) creates one. Plans are not enforced before
  M6 (plan decision 30 applies only to public sign-up).

### Open questions for the founder (defaults are built; nothing is blocked)

- Switch organisation (ED-59): no password when switching (the target's own code only); the phone blocks a switch
  while actions wait; the Switch list can name more organisations than the sign-in screen; one shared web address for
  the beta (organisation hostnames would turn switching off).
- Operator console (ED-58): an IP allow-list or separate address for production; password and code changes only
  through the CLI for the beta; should suspending also sign the organisation's people out (today their sessions are kept and refused with "This workspace is not active", B.60); the owner's email shown in
  the list (privacy documents); ED-05 (move the app off the identity tables onto its own narrow database role): **done**
  (M4-DB-01, ED-61).
- Data export (ED-63): the audit log window (365 days); refuse API keys (default) or allow them with a dedicated
  permission; a dedicated permission instead of `organisation:manage` once custom roles exist; 7 days of retention;
  archives over 4 GiB (zip64 or parts) only when a partner needs it; email on by default for the ready notice.
- First-run set-up (ED-60): also open the guide right after "Accept invitation"; "first label printed" = the first
  label PDF made; no backfill of activation dates for existing organisations; confirm a currency change once prices
  exist.

- Retention (ED-62): the default periods (audit log 36 months, asset history 84); erasure keeps old audit diffs as
  written until their month is dropped (scrub them instead? a question for the DPDP review, M4-CLD-03); a purge
  button in the operator console after the beta.

- **M4 next:** the cloud infrastructure, monitoring and backups, production configuration (M4-CLD-01), the mobile
  app's Cloud default, DPDP documents (the data export of M4-SHA-02 is how support answers an access request,
  ED-63).

## 3c. M5 — migration, licences, reports, API 🟡

Started 2026-12-07 with the licences (they come first: the Snipe-IT importer and the reports use licence seats).
Licences released as **v0.5.1** (2026-12-07); the Snipe-IT importer and reports released as **v0.5.3** (2026-12-08,
0.5.2 inside it), see [VERSION.md](VERSION.md). **Done:** **0.5.2 Snipe-IT
importer** (M5-SNIPE-01..05: a saved connection with an encrypted token, a rate-limited, resumable, SSRF-safe API
client, every object type staged with a dry run and a reconciliation report, optional history, a web wizard) and
**0.5.3 reports and dashboard** (M5-RPT-01..04: ten standard reports with CSV and Excel export, depreciation, the
fixed-widget dashboard). **Released as v0.5.4** (2026-12-08): webhooks (M5-HOOK-01..03) and the audit log screen (M5-AUD-01/02).
Then 0.5.5 API keys and the complete API: **the complete API** (M5-API-03..05) and **API keys and rate limits** (M5-API-01, 02, 06), released as **v0.5.5** (2026-12-08).

**2026-12-09, M5 checklist automated run** ([run file](acceptance/m5-checklist-run-2026-12-09.md), AUDIT B.75): every
section run without the founder on a production-like stack: 133 OK, 5 Not OK, 12 not runnable here (the phone, a real
Snipe-IT, the optional day-long auto-pause, the founder's ED-76 decision). Bugs found: Snipe-IT **Test
connection** always fails on the web (S3-S5), a Snipe-IT custom field dropped when its key exists in another category
(S13), raw codes in three reports (step 9), "kept for 1 months"; **all four fixed the same day** (released as
v0.5.6; VERSION, AUDIT B.75, ED-71 amendment 2026-12-09). The 0.5.1 run's key-on-Match-columns bug is fixed.
The Snipe-IT section used the repository's fake Snipe-IT: the founder's run against a real one is still open.

### v0.5.6 — M5 performance pass ✅ (2026-12-09)

- **Story:** M5-QA-01. Verification [AUDIT.md](AUDIT.md) B.76; no migration, no API change.
- **Measured** (2 x 50,000 assets, 5,000 licences with 55,000 seats each, 2 x 300,000 audit entries over a year,
  2 x 200,000 history rows, 100,000 deliveries of one webhook; through PgBouncer and direct, 10 connections, serial
  and cold): 51 endpoints within budget. Worst p95 through PgBouncer: registry 81 ms (list), licences 155 ms (free-seat
  filter), reports 428 ms (depreciation with totals, of 500), overview 275 ms, dashboard 96 ms, audit log 73 ms,
  delivery log 55 ms; an API key adds about 2 ms p50 / 4 ms p95 to a read (serial, pooled).
- **Fixed:** six reports answered HTTP 500 under ten concurrent requests in the compose stack (Postgres ran out of
  Docker's 64 MB `/dev/shm`; `shm_size: 512mb`); the real database error was hidden behind "transaction aborted";
  report exports read 5,000 rows per statement instead of 500 (inventory export 13.3 s -> 4.0 s).
- **Nightly:** the seed adds the M5 data model and the perf check measures 51 endpoints (licences, the 11 reports, the
  overview, widgets, audit log and facets, delivery log, API keys); reports and the overview at 2 connections (on the
  runner's 4 CPUs ten at once measure CPU saturation; budgets unchanged).
- **Not measured:** the Snipe-IT staging tables; more than 6 organisations in one database; organisations above
  50,000 assets; the nightly on GitHub itself.

### v0.5.5 — The complete API ✅ (2026-12-08)

- **Stories:** M5-API-03, M5-API-04, M5-API-05. Decision ED-76; verification [AUDIT.md](AUDIT.md) B.74; no
  migration; user guide [20](guides/20-use-the-api.md); developer docs [developers/](developers/README.md).
- **Built:** the **UI-API parity gate** (CI fails when the web app calls something the contract does not document;
  the manifest `apps/web/src/lib/ui-actions.ts` is derived from the web's API calls: 271 actions, none missing); an
  **example request and answer and a curl sample for every operation**, and the fix for every error code, in the
  contract; **developer docs** under `docs/developers/` (getting started with curl and PowerShell, authentication,
  pagination, ETag, Idempotency-Key, the error catalogue, webhooks, the API changelog, a deprecation policy, 6 months since 2026-12-10);
  a generated **Postman collection** and a self-contained **HTML reference** (CI artifact); the **TypeScript client**
  ready to publish (README, package fields, an `apiKey` option); the **API conformance suite** that walks every
  operation and checks errors, pagination, ETag/If-Match, Idempotency-Key, bulk, audit and outbox (direct and
  pooled, about 10-25 s each).
- **Gaps closed:** the import rows list's page size documented as it is (1-500, default 100); CI now checks that the
  contract and API.md are what their generators make; the client can send an API key.
- **Not built:** publishing the docs site and the npm package (founder questions 1 and 2 of ED-76); a Python client
  (backlog "Could").
- 👤 Founder: the [0.5.5 developer-docs section of m5-checklist.md](acceptance/m5-checklist.md#055-checklist-developer-docs)
  (open the HTML reference, import the Postman collection, one call with a key).

### v0.5.5 — API keys and rate limits ✅ (2026-12-08)

- **Stories:** M5-API-01, M5-API-02, M5-API-06. Decision ED-75; verification [AUDIT.md](AUDIT.md) B.73; migration
  0440; user guide [19](guides/19-api-keys.md).
- **Built:** **Settings > API keys** (Administrators, `apikey:manage`): the list with owner, permissions, created,
  expires, last used (time and address), status (Active, Expired, Revoked, Disabled) and a **Limited** warning; a
  create dialog with the permissions grouped by area, the quick choices **Read only** and **Custodian: check out /
  check in**, an expiry of 30, 90 or 365 days or never; the key shown once with **Copy**; **Revoke** with a
  confirmation. A key acts for its owner and is cut down to the owner's permissions and site at every request; no
  wildcards, never `apikey:manage`, at most 50 in use; create refuses an `Idempotency-Key`. The audit log names keys.
  **Rate limits:** all keys of an organisation together, 120 a minute by default (`RATE_LIMIT_PER_MINUTE`, 0 = none),
  an organisation's own limit with `cli tenant:api-limit`; `RateLimit-*` headers, `429` with `Retry-After`; counted in
  PostgreSQL so several API servers share one count (about 1 ms a request); people on the web and phone not
  counted. **Isolation suite:** API-key passes in the route replay and the site-limited replay, and a new suite for
  webhook SSRF addresses, every view, the Snipe-IT staging rows and the webhook delivery partitions, direct and
  pooled.
- **Not built:** keys owned by the organisation instead of a person, per-plan limits (plans are M6), the limit in the
  operator console (ED-75 founder questions 4 and 6).
- 👤 Founder: the [0.5.5 section of m5-checklist.md](acceptance/m5-checklist.md#055-checklist-api-keys).

### v0.5.4 — Webhooks ✅ (2026-12-08)

- **Stories:** M5-HOOK-01, M5-HOOK-02, M5-HOOK-03. Decision ED-74; verification [AUDIT.md](AUDIT.md) B.72;
  migration 0420; user guide [18](guides/18-webhooks.md).
- **Built:** **Settings > Webhooks** (Administrators, new permission `webhook:manage`): endpoints with an `https`
  address, a description and the events to send (asset created, updated, checked out, checked in, status changed,
  licence expiring, stocktake completed, loan overdue); the signing secret shown once; **Send test event**, pause,
  resume, edit, delete. Events go out from the outbox relay as signed JSON (`X-Signature: v1=` HMAC-SHA256 over
  `timestamp.body`, `X-Timestamp`, `X-Event-Id`), `data` = the record as the API returns it; 8 tries over about 24
  hours, then failed; an endpoint that keeps failing pauses itself and the Administrators are notified. The delivery
  log (filters, headers, body, answer, tries, **Send again**) and **Rotate secret** (both signatures for 24 hours).
  Addresses go through the SSRF guard at save and on every connection; redirects are never followed. First attempt
  2.9 s p95 after the change (budget 30 s).
- **Not built:** webhooks on the phone (not in scope); a "send everything missed while paused" button (founder
  question 1 of ED-74).
- 👤 Founder: the [0.5.4 section of m5-checklist.md](acceptance/m5-checklist.md#054-checklist-webhooks) (a free
  request bin such as webhook.site, or a local receiver).

### v0.5.4 — The audit log screen ✅ (2026-12-08)

- **Stories:** M5-AUD-01, M5-AUD-02. Decision ED-73; verification [AUDIT.md](AUDIT.md) B.71; migration 0400; user
  guide [17](guides/17-audit-log.md).
- **Built:** Settings > **Audit log** (Administrator, Asset manager, Auditor; never a site-limited user): every change
  with who, when, the action, the record and the IP address; filters by who, kind of actor, kind of record, action and
  dates, kept in the address; pages; a details panel with the before and after of each field, secrets always
  **Hidden**, a link to the record while it exists; **Export CSV** / **Export XLSX** through the export job (audited
  as a sensitive read). **How long entries are kept**: as long as the service keeps them (36 months, the default) or
  1 to 24 months, set by an organisation-wide Administrator; the nightly clean-up removes older entries for that
  organisation only, as the retention role, and records **Audit log purged** in the log. The app's database role
  still cannot delete an entry.
- **Not built:** the audit log on the phone (not in scope); retention per plan tier (billing, M6).
- 👤 Founder: the [0.5.4 audit log section of m5-checklist.md](acceptance/m5-checklist.md#054-checklist-the-audit-log);
  question in ED-73: the default retention and the plan tiers (recommendation: keep 36 months for everyone during the
  beta; in M6 the plan sets the maximum).

### v0.5.3 — Reports and dashboard ✅ (2026-12-08)

- **Stories:** M5-RPT-01, M5-RPT-02, M5-RPT-03, M5-RPT-04. Decision ED-72; verification [AUDIT.md](AUDIT.md) B.70;
  migrations 0380 and 0381; user guide [16](guides/16-reports.md).
- **Built:** **Reports** in the menu (Administrator, Asset manager, Auditor): inventory, assets by location, by
  assignee, asset age, warranty expiry, licence expiry, check-out history, stocktake differences, cost summary,
  loaners and overdue, depreciation; filters per report, a column chooser, sorting, pages, totals per currency (never
  added across currencies), **Export CSV** and **Export XLSX** through the export job (audited); the dashboard's **At
  a glance** widgets (counts by status, category and place, expiring warranties and licences, recent activity), each
  loaded on its own (overdue returns and low stock are the **Needs attention** panels); the **Reports overview** (six
  summary cards with the change against the previous period, four activity charts, every report in five groups); straight-line depreciation (model months and residual %, asset months
  and residual value, **Book value** on the asset page). Site-limited users see their sites only. Measured at 50,000
  assets: every report's first page and every widget at most 233 ms p95 (budget 500).
- **Permissions:** new `report:read` for the Asset manager and the Auditor; the Auditor may now export.
- **Not built:** reports on the phone (not in scope); custom reports and dashboards (v2).
- 👤 Founder: the [0.5.3 section of m5-checklist.md](acceptance/m5-checklist.md#053-checklist-reports-and-dashboard);
  (decided 2026-12-08: no reports for Technicians and Viewers; the Auditor keeps exporting).

### 0.5.2 — Snipe-IT importer ✅ (released in v0.5.3, 2026-12-08)

- **Stories:** M5-SNIPE-01, -02, -03, -04, -05. Decision ED-71; verification [AUDIT.md](AUDIT.md) B.69; user guide
  [15](guides/15-migrate-from-snipe-it.md); founder checklist [m5-checklist.md](acceptance/m5-checklist.md), section
  "0.5.2 checklist: Snipe-IT importer". Migration 0360 (`integration_connection`, `snipeit_run`, `snipeit_record`,
  `external_ref`); permission `integration:manage` (Administrator, organisation-wide).
- **What it does:** Imports > Import from Snipe-IT: connect (address + API token, or a saved connection whose token
  is stored encrypted and never shown), test, choose kinds, read (paced at 120 requests a minute by default, 429
  waited out, resumable), a dry run of the whole move through child imports of the M2 importer, import stage by stage,
  report per kind; optional check-out history (activity report) and asset files (virus-scanned). Re-runs update and
  never duplicate (crosswalk). Private, loopback and metadata addresses are refused (new outbound module).
- **Not done / founder:** the run against a real Snipe-IT (checklist S1-S20); the dockerised Snipe-IT CI bench is
  built after that run (founder 2026-12-08, ED-71 amendment); google2snipe's org unit names the department; Snipe-IT response fields the public reference does not show
  (users, seats, activity rows) are read defensively and unverified against a live instance.

### v0.5.1 — Software licences ✅ (2026-12-07)

- **Stories:** M5-LIC-01, M5-LIC-02, M5-LIC-03, M5-LIC-04. Decision ED-66; verification [AUDIT.md](AUDIT.md) B.63;
  migration 0300; user guide [14](guides/14-software-licences.md).
- **Built:**
  - web: **Licences** (list with the filters expiring, expired, over-assigned, with free seats, publisher, vendor; new and edit;
    archive), a licence's page with **Show key** (Administrator and Asset manager only, audited), seats **In use** and
    **History**, **Assign seat** to a person or a device, **Free seat**, **Give to someone else**; a **Licences** card on
    the asset and person pages; Settings > Organisation > **Expiry alerts**; categories of kind **Licence**; import
    types **Licences** and **Licence seats**; the mock API and a mock e2e spec;
  - the key envelope-encrypted per organisation and licence, never in a read, a list, the audit log, an event, any
    import response (Match columns included, for every role, since the B.64 fix) or the data export (tested); a
    licence import's uploaded file downloadable only with `license:reveal`;
  - seats never exceed the licence, also under concurrency (40 parallel assignments on 7 seats: exactly 7);
  - the daily `expiry.alerts` job: licences 60/30/7 days before, warranties 30 days before, each once, in the bell and
    the digest; `cli alerts:expiry --slug <slug>` runs it now;
  - permissions: everyone reads licences (a site-limited reader sees only the seats of its site), the Asset manager
    manages them and may reveal keys (org-wide only);
  - the offboarding purge, the person erasure (seats kept, id only) and the full data export cover the new tables;
  - the phone (founder decision 2026-12-07): **Licences** on a scanned asset's card and on a small person view (from
    the loan desk's borrower and the card's holder); **Add licence** (bottom sheet) and **Free seat** for Asset
    managers, through the retry queue (exactly once), with Undo for 10 s.
- **Not built:** the Free plan's 25-licence limit (with billing, M6); on the phone a licence list (M5-LIC-05) and Show
  key (M5-LIC-06), both noted, on request.
- 👤 Founder: the [0.5.1 section of m5-checklist.md](acceptance/m5-checklist.md#051-checklist-software-licences).

### External test report of 2026-12-04 ✅ (released in v0.5.1, 2026-12-07)

- An outside tester's report on `94505e9`: 48 findings (7 Medium, 35 Low, 6 Cosmetic, no High), every one reproduced
  on `main` first and given a verdict in [the triage](acceptance/bug-report-2026-12-04-triage.md): about 38 fixed,
  about 8 by design (with the reason), 2 planned (AT-012 audit log screen M5-AUD-01, AT-030 API key screen M5-API-01).
  Groups: custody and data integrity (B.65, ED-67), security and sign-in (B.66, ED-68), web screens (B.67, ED-69),
  phone and tablet layout (B.68, ED-70). The report folder itself was removed by the founder; the triage is the record.
- **Founder decisions 2026-12-07 ("go with your recommendations"), done:** a warning (never a block) when checking out
  an asset with an open repair (AT-014); Edit and Delete for repairs on the web (AT-029); no archive of a consumable or
  accessory with stock on hand (AT-034); imports default to "locations must exist" once an organisation has any
  (AT-036); a sliding login lockout per account and address with an account-wide cap (AT-009); new company-limited
  grants refused (AT-010); passwords repeating a short pattern refused (AT-015); kept as they are: Retired does not
  archive (AT-001), duplicate serials warn (AT-013), the Technician's rights, now documented in guide 07 (AT-028).
- Also on the founder's reports: the phone tab bar keeps the raised **Scan** centred when a tab is hidden (a Viewer
  has no Loaners tab).

## 3d. M6 — Cloud launch 🟡

Started 2026-12-09 with the pieces that need no founder accounts: plans and entitlements and public self-service sign-up.
The payment provider is **Razorpay** (decision 33, 2026-12-10; its account is the founder's); its integration is built
(ED-79, released as v0.6.3) and waits on the live keys, the prices and the GST settings; the store submissions and the
external pen test wait on the founder.

### v0.6.1 — plans and self-service sign-up ✅ (2026-12-09)

- **Stories:** M6-BILL-02 (entitlements and the active-asset meter), M6-BILL-04 (parity tests), M6-BILL-05
  (operator-managed plans), M6-TOPS-01 (self-service sign-up), M6-TOPS-03 (the daily organisation limits). Decisions
  [ED-77, ED-78](engineering/decisions.md); verification [AUDIT.md](AUDIT.md) B.77, B.78; migrations 0510, 0520; contract
  block `[M6-PLANS]`; founder's check [m6-checklist.md](acceptance/m6-checklist.md) 0.6.1; user guides
  [21](guides/21-plans-and-billing.md), [22](guides/22-sign-up.md).
- **Plans:** one plan table in code (Free 250 active assets and 25 licences, Starter 500 with site limits, Pro 2,500 with
  the SAML add-on, Enterprise by agreement; unlimited users and every module on every plan; API 60 / 120 / 600), a plan
  row per organisation in the control plane; no row = **Free** (no exemption: every organisation starts on Free and an
  operator sets another plan; the demo seed puts the demo organisations on Pro). No price is shown until F-23.
- **The meter:** retired, disposed and archived assets never count; at the limit adding is refused (`403
  plan-limit-reached`, "Your plan allows 250 active assets. Retire assets or upgrade.") on every path that adds (form,
  clone, receipts, restore, out of Retired, imports and Snipe-IT as a whole); reads, export, check-out and check-in,
  retiring and archiving always work. A banner from 90 %; Settings > Plan and billing; module flags ready.
- **Operator-managed plans:** the console's **Plan** action (plan, payment way, overrides, SAML add-on, contract,
  grace, note; audited), reminders to every operator 30 and 7 days before a contract ends, the Free limits after the
  grace (worked out on every read).
- **Sign-up, in two steps** (founder 2026-12-09, ED-78 amendment, migration 0540): "Don't have an account? **Sign
  up**" on the sign-in page takes only the person (name, work email, password); nothing before the email is verified;
  the link opens **Create your organisation** (7 days to finish; the invitations of the email first, with **Join**),
  then the organisation on Free in seconds with the person signed in as Administrator and the set-up guide open; **Finish
  creating your organisation** on the sign-in page sends a new link. **Create an organisation** in the user menu for
  signed-in people (the same step; the same password; the session switches there). One Free organisation per person (a
  paid plan through the placeholder checkout; no customer request for approval since 2026-12-10, and no operator approval since 2026-12-11 (0.6.7): a special case is the operator's **Create organisation**); honeypot,
  timing check and daily limits (refusals in the security log); the funnel; `SIGNUP_ENABLED` (off in production)
  governs both.
- **Placeholder:** card plans use a fake payment provider in development and tests only (refused in production) until
  Razorpay is connected (decision 33).
- **Also in v0.6.1:** the Change plan cards list what each plan includes (Free says "Free", Starter and Pro "Price
  coming soon", Enterprise "Price on request"; "Upgrade to ..." / "Move to ..." with a warning when over the smaller
  plan's limits); the API key permission picker and the webhook event picker as one row per area (one shared
  component); the phone app opens on Sign in with the Cloud address built in and the web's "Connect the mobile app"
  card is gone (plan decision 32; Expo Go uses `apps/mobile/.env`); the phone's "Lost this phone?" note.
- **Founder questions** (recommendations built): ED-77 1-8 (which features in which plan, design partners get a plan
  set by the operator, hard or soft limit on paid plans, audit retention per plan, grace and reminders, the Pro trial, usage for
  administrators only, no prices until F-23) and ED-78 1-6 (no CAPTCHA, the daily limits, disposable domains, mail about approvals (moot since 0.6.7: no approvals),
  `SIGNUP_ENABLED` at the launch, who counts as a person).
- **Not done here:** the payment provider and its checkout, portal, proration, dunning and tax (M6-BILL-01, M6-BILL-03,
  👤 F-17); organisation-type templates in the sign-up; a "Create an organisation" link in the phone app; audit retention by plan (founder question).

### v0.6.2 — sign in finishes a sign-up ✅ (2026-12-10)

- **Founder decision 2026-12-09** (ED-78 amendment, AUDIT B.78, no migration): a person who signed up but did not
  finish signs in with the sign-up's email and password: **Confirm your email** (Send again) when the link was not
  opened, otherwise **Create your organisation** in place on the sign-in page (a 30-minute token for the step; no
  session until an organisation is created or joined). **Finish creating your organisation** and `/signup/resume` are
  gone. A wrong password, an unknown email and an expired sign-up still answer the same 401 at the same cost and count
  toward the same lockout; the phone says to finish on the web (`403 signup-unfinished`).
- **Security fix, same day** (ED-78 amendment, migration 0550): signing up again with someone's email no longer
  replaces the waiting sign-up's password; the link's page asks for the password chosen (or **Set a new one**) before it
  is used, closing an account-takeover path.

### v0.6.3 — Razorpay payments ✅ (2026-12-10)

- **Stories:** M6-BILL-01 (Razorpay plans and checkout) built; M6-BILL-03 card parts built (dunning with grace,
  cancel, change plan without proration, invoices through Razorpay). Decision [ED-79](engineering/decisions.md);
  verification [AUDIT.md](AUDIT.md) B.79; migration 0560; contract block `[M6-RAZORPAY]` (325 operations); runbook
  [razorpay.md](engineering/razorpay.md); founder's test-mode check [m6-checklist.md](acceptance/m6-checklist.md)
  "Razorpay test mode"; user guide [21](guides/21-plans-and-billing.md).
- **Checkout:** Settings > Plan and billing shows Razorpay's monthly and yearly prices of each configured plan
  ("Prices are not set yet" without one); **Upgrade** / **Change plan** opens Razorpay Checkout and the plan changes
  only after our server verified the signature (constant time, against the subscription we created for that
  organisation) and fetched the subscription on the plan it was created on. Sign-up and Create an organisation on a
  paid plan pay first (`202`, then created); a paid but unfinished one is reused.
- **Webhooks:** signed, acted on once per event id, out-of-order safe (the subscription is fetched from Razorpay),
  `502` when Razorpay is unreachable so it delivers again; no payload kept.
- **Dunning, cancel, change, invoices:** a failed renewal keeps the plan 7 days (`BILLING_PAYMENT_GRACE_DAYS`) while
  Razorpay retries, the Administrators are notified, then the Free limits; **Cancel subscription** at the end of the
  paid period; **Change plan** is a new subscription, the old one cancelled, **no proration**; invoices listed with
  Razorpay's hosted pages. **Tax:** Razorpay's GST settings (👤).
- **Soft limit** (ED-77 question 3): Starter and Pro paid by card may go up to 20 % over the active-asset limit for
  30 days; Free and invoiced plans stay hard.
- **Operators:** the subscription read-only in the Plan dialog; plan changes by Razorpay in both audit logs; the CLI
  `billing:razorpay-sync-plans` (amounts in paise, `--dry-run`).
- **Live check:** the opt-in `razorpay-live-test.mjs` against the founder's test account on 2026-12-10: 17 of 17
  passed.
- **Founder questions** (recommendations built): ED-79 1-8 (prices and live plans, no proration, 7 days of grace, GST
  settings, paid but unfinished sign-ups, the soft-limit numbers, international cards and UPI AutoPay limits, 10-year
  subscriptions).
- **Left:** live keys and `PAYMENT_PROVIDER=razorpay` on the Cloud, the live webhook URL and secret, prices (F-23) and
  the live plans from the sync CLI, the GST settings in Razorpay; ~~the CSP script and frame policy (SR-16) with
  Razorpay's origins~~ (done 2026-12-17, ED-92); a sweep of paid but unfinished sign-ups (later).

### v0.6.5 — Delete my account ✅ (2026-12-10)

- **Stories:** M6-MOBL-02, the account-deletion part (store readiness row 2: Apple 5.1.1(v), Google Play's account
  deletion policy; client requirement 11; DPDP Act). Decision [ED-80](engineering/decisions.md); verification
  [AUDIT.md](AUDIT.md) B.81; migration 0580 (`identity.account_deletion`); contract block `[M6-MOBL-02]` (7 operations,
  332 in all; problem code `last-administrator`); user guide [23](guides/23-delete-your-account.md); founder steps in
  [m6-checklist.md](acceptance/m6-checklist.md) "Delete my account".
- **The person:** web Account > Security > Delete my account... (Account > Delete account), phone Me > Delete my
  account; password plus the authenticator code when enrolled; the login is switched off at once (signed out
  everywhere, API keys revoked), personal data erased after 7 days by the scheduler as the retention role (ED-62's
  erasure), **Cancel the deletion** from the email until then; "all my logins" mails a confirmation link to each other
  organisation's login (its own code asked, nothing changes there before, no organisation learns about another).
- **Rules:** the only active Administrator is refused (`409 last-administrator`, with the way out); items still checked
  out are allowed (kept under "Erased person"; the Administrators are notified); the phone never queues it and waits
  while its queue holds actions.
- **Administrators:** Settings > Users > Delete account and Cancel account deletion; a deletion the person asked for
  is theirs to cancel.
- **Public page:** `/delete-account` (no sign-in), linked from the phone and the "being deleted" page (not from the sign-in page, founder 2026-12-11);
  draft text for the lawyer; the final URL will be on the marketing site.
- **Founder questions** (recommendations built): ED-80 1-8 (7 days of grace; closing an organisation by support for
  now; data export archives deleted with an erasure; the Administrators' notification names the person; the support
  mailbox and final URL; who may delete; 72-hour confirmation links; backups).
- **Left:** the lawyer's text and the final public URL (F-11, F-31, F-03), the support mailbox (F-27), then
  `expo.extra.links.deleteAccount` and the Play Console's deletion URL; organisation self-deletion (later).

### v0.6.6 — Plan limits ✅ (2026-12-11)

- **Stories:** M6-TOPS-03 (the quotas; the per-tenant usage and error views stay open) and M6-BILL-03 (audit retention
  by plan, the sweep of paid but unfinished sign-ups). Decision [ED-81](engineering/decisions.md); verification
  [AUDIT.md](AUDIT.md) B.82; migration 0600 (`app.plan_usage`, the `tenant_plan` overrides, the sweep's columns);
  contract block `[M6-LIMITS]` (2 operations, 334 in all; problem codes `storage-limit-reached`,
  `export-quota-exceeded`); user guide [21](guides/21-plans-and-billing.md); founder steps in
  [m6-checklist.md](acceptance/m6-checklist.md) "Plan limits". The support console (ED-82) joins this release
  separately.
- **Storage:** Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement (250 GB to start); a new upload at the limit
  is refused ("Your plan includes 1 GB of files. Delete files or upgrade."), downloads, deletes and exports never; the
  90 % banner; the bar on Settings > Plan and billing and in the operator console; exports and data-export archives
  never count.
- **Over the plan's storage** (founder 2026-12-10, migration 0640): the files are kept and new uploads refused; the day
  it went over is recorded, the Administrators are reminded when it first goes over and then monthly, the banner and
  meter say "since (date)" with links to Data export and Plan and billing. After 12 months continuously over (warnings
  at 30 and 7 days, a data export offered) the oldest files would be removed: decided in ED-81, **not built**
  (M6-TOPS-05); the Terms of Service (F-11) must state it.
- **Audit retention:** the plan sets the longest (Free 1 month, Starter 12, Pro 36, Enterprise as agreed); Settings >
  Audit log offers less, greys the rest out "available on Pro"; a smaller plan only after 30 days' notice to the
  Administrators; existing organisations start from 36 months.
- **Jobs:** imports at once 1 / 2 / 3 / 4, list exports waiting 3 / 5 / 8 / 12, rows per import 5,000 / 25,000 / 100,000,
  each refusal naming the plan.
- **Sign-ups:** a paid sign-up never finished is cancelled and refunded after 7 days through Razorpay (or an operator's
  task), with an email; the operator console lists them.
- **Settings > Plan and billing redesigned** (founder review 2026-12-10): one width, a summary card, a usage card,
  "What your plan includes" removed, prices without ".00" in Indian grouping.
- **Founder questions** (recommendations built): ED-81 1-8. Before the release reaches the Cloud, give the design
  partners their plan, or the ones on Free get the audit retention notice.
- **Left:** per-tenant usage and error views from logs and traces (M6-TOPS-03); a weighted per-tenant job scheduler if
  the queue ever needs one.
### v0.6.6 — the support console ✅ (2026-12-11)

- **Stories:** M6-TOPS-04 (time-boxed, tenant-approved, fully audited access by our staff; no standing access).
  Decision [ED-82](engineering/decisions.md); verification [AUDIT.md](AUDIT.md) B.83; migration 0620 (tenant tables
  `support_grant`, `support_session`, control-plane `support_grant_lookup`, `support_session_lookup`, `actor_type`
  `support`); contract block `[M6-TOPS-04]` (8 operations, 342 in all with ED-81; 4 problem codes); user guide
  [24](guides/24-let-support-look-in.md); runbook [operator-console.md](engineering/operator-console.md) section 9;
  founder steps in [m6-checklist.md](acceptance/m6-checklist.md) "Support console".
- **The customer:** Settings > Support access: 1 hour, 24 hours (default) or 7 days; read-only by default or "Allow
  changes"; a note; Revoke; expiry by itself; one grant at a time; the list of support sessions and what each did; the
  Administrators emailed when a session starts.
- **The operator:** the console's Support access column (one short badge, the note in its tooltip); Start support
  session... in the row's Actions menu with the authenticator code again and
  a reason; at most an hour (`SUPPORT_SESSION_MINUTES`), never past the grant; the customer's web app with a permanent
  support banner and End session; the Support sessions list with End.
- **Rules:** a separate principal (`actor_type: support`) acting for the granting Administrator, never the customer's
  login; read-only refuses every change (`403 support-read-only`); a fixed deny-list at every level (`403
  support-not-allowed`); every request in both audit logs; no way in without a grant in force; web only (no support
  mode on the phone).
- **Founder questions** (recommendations built): ED-82 1-11 (24 hours by default; read-only by default; the reason
  required; the Administrators emailed; 1 hour per session; a separate principal; the deny-list; no audit log screen
  for support; one grant at a time; no SSO yet; web only).
- **Left:** SSO for our staff once a vendor is chosen (ED-82, Later); the release.

### v0.6.7 — the public website ✅ (2026-12-11)

- **Story:** M6-GTM-01 (public docs and pricing), first part; F-25 (name and domain), F-15 (logo) still open.
  Verification [AUDIT.md](AUDIT.md) B.84.
- **Built:** `apps/site`, a Next.js 16 static export with the app's tokens and a System / Light / Dark toggle: Home,
  Features, Pricing (the API plan table's limits, provisional prices of plan decision 34, Monthly / Yearly, + GST,
  Enterprise Contact us), Security and privacy, Help (the 23 customer guides of `docs/guides`, rendered at build time
  with their screenshots), Contact, Privacy policy and Terms of service (**DRAFT FOR THE LAWYER**), the public Delete
  your account page (for the store listings), 404, sitemap.xml, robots.txt, canonical and Open Graph tags.
- **Settings:** `apps/site/site.config.ts` (`productName`, `domain`, `appUrl`, `supportEmail`, `companyName`,
  `contactAddress`, `ogImage`, `tagline`, `hostingRegion`; `NEXT_PUBLIC_SITE_*` overrides at build time). A unit test
  fails when a page spells a brand fact itself.
- **Run:** `pnpm --filter @assettracker/site dev` (http://localhost:3005), or `pnpm turbo run build
  --filter=@assettracker/site...` then `pnpm --filter @assettracker/site serve`.
- **Left:** the name, domain and logo (👤 F-25, F-15), the lawyer's privacy policy and terms (👤 F-11, F-31), hosting
  of the site (CloudFront or similar) and its domain, comparison pages, a changelog page and the developer docs site
  (rest of M6-GTM-01).
### v0.6.7 — Help and support ✅ (2026-12-11)

- **Stories:** M6-TOPS-06 (a way to reach the Asset Tracker team from inside the app, founder decision 2026-12-11).
  Decision [ED-83](engineering/decisions.md); verification [AUDIT.md](AUDIT.md) B.85; migration 0660
  (`app.support_request`); contract block `[M6-TOPS-06]` (1 operation, 343 in all; tag Support); user guide
  [25](guides/25-get-help.md); founder steps in [m6-checklist.md](acceptance/m6-checklist.md) "Help and support".
- **Web:** Help and support in the user menu and the command palette (`/help`): Contact support (Question / Something
  is not working / Billing / Other, a message of 10-5000 characters, "You may reply to" read-only; the reference
  SR-... and "We reply by email"), the support address, "If we need to look into your data" (Administrators get the
  link to Settings > Support access, everybody else "ask your Administrator"), the guides by title.
- **Phone:** a Help and support row on the Me tab with the address (tap to email), the same form, and the support
  access text (support looks in through the web app only).
- **API:** `POST /v1/support/requests` (a person only: never an API key or a support session; 5 per person an hour,
  `429`), stored in the organisation and in its data export, audited, mailed through the outbox to `SUPPORT_EMAIL` with
  the organisation, the person, the plan and the app (never a secret), and a confirmation to the person.
- **One support address** for the web, the phone and the API: `packages/schemas/src/support.ts`
  (`support@assettrack.com`, a placeholder).
- **TODO:** the real support address and the help desk are the founder's (FOUNDER-TODO). The guide links and the
  operator console's Support requests list are done (released in 0.6.8: see the next section).
- **Left:** the release.

### v0.6.9 — an erased person's Contact support messages ✅ (2026-12-14)

- **Request:** founder 2026-12-11. Decisions: ED-62, ED-80 and ED-83 amendments; verification [AUDIT.md](AUDIT.md)
  B.90; migration 0720 (column UPDATE grant for `app_retention`); no contract change.
- **Done:** `person:erase` and the erasure 7 days after Delete my account (the same code) keep each of the person's
  messages in `app.support_request` (reference, subject, app version, time, the login now "Erased person") but replace
  the text by "[Message erased]" and empty the user agent; the operator console's copies are deleted as before; a
  second run changes nothing; the operator audit row counts the cleared rows; the full data export shows the marker.
  Guides 23 and 25 and the Delete account texts (web, website) say so.
- **Left:** the release.

### v0.6.8 — Help and support follow-ups ✅ (2026-12-11)

- **Request:** founder 2026-12-11 (three follow-ups). Decisions: ED-83, ED-58 and ED-77 amendments; verification
  [AUDIT.md](AUDIT.md) B.89; migration 0700; contract block `[OPS-SUPPORT-REQUESTS]` (1 operation, 344 in all).
- **SAML "(coming soon)":** the plan lines of the app and of the API catalogue say SAML single sign-on is coming soon
  (it is not built, M6-SSO); the website shows the API's lines word for word; the operator's SAML add-on checkbox says
  "Not built yet: the add-on is recorded for the contract."
- **Guides linked:** the web Help page links every customer guide to the public website (`NEXT_PUBLIC_SITE_URL`, a new
  build setting of the web app, default `http://localhost:3005`), in a new tab; the list is `GUIDES` of
  `@assettracker/schemas` (a test fails when a guide has no entry); the phone's Help and support has a Guides row; the
  website's Contact and Help pages link Help and support in the app (`${appUrl}/help`).
- **Operator console > Support requests:** the Contact support messages of every organisation (filters, pages, a
  drawer with the whole message), read from `identity.support_request_lookup`, a control-plane copy the api writes
  with each message (backfilled by migration 0700); the console still reads no tenant table.

- **Fixed:** the worker did not mail Contact support messages (the subscriber needed the sign-in pool, which only the
  api has); it reads the directory with the runtime role now.
- **Left:** the release; set `NEXT_PUBLIC_SITE_URL` (and the phone's `CLOUD_SITE_URL`) once the website's domain is
  decided (F-25).

### v0.6.9 — the nightly performance run green again ✅ (2026-12-14)

- **Request:** the nightly Performance workflow failed every night from 2026-12-08 to 2026-12-13. Verification
  [AUDIT.md](AUDIT.md) B.92 (bisect per failure, before and after numbers); migration 0760 (an index); no contract
  change.
- **Done:** an import counts the plan's asset limit once per batch instead of once per row (quadratic since the plan
  limits of 0.6.1); the scoped Reports overview reads the scope's assets through the new index instead of every
  asset; the depreciation report's total comes from its totals; the workflow runs the two 100,000-row import suites
  one at a time (same budgets); two test fixes (the import sampler, the registry sorts' plan check).
- **Left:** the release; the next nightly run confirms on the GitHub runner.

### v0.6.9 — Time zones ✅ (2026-12-14)

- **Request:** founder 2026-12-11 (the recommendation approved). Decision: ED-84 (ED-21 amended); backlog M6-TOPS-07;
  verification [AUDIT.md](AUDIT.md) B.91; migration 0740; contract: `PATCH /v1/auth/me` and the `time_zone` fields
  (345 operations).
- **The organisation's time zone:** Settings > Organisation and the set-up guide's first step; existing organisations
  start on Asia/Kolkata, a new one takes the creating browser's zone. "Today", overdue, due today, alerts, reports,
  date filters and export dates follow it; dates without a time never shift.
- **Mails at about 08:00 local:** loan alerts, expiry alerts, the digest and the plan limits notices run once per
  organisation and local day from 08:00 there (hourly producers and the ledger `app.daily_job_run`).
- **A person's own zone:** Account > Preferences (Account > Security until 0.8.0) on the web and Me on the phone ("Same as the organisation" or a zone);
  the apps and the mails to the person show times in it.
- **Left:** the release.

### v0.6.7 — the operator audit log made useful ✅ (2026-12-11)

- **Request:** founder 2026-12-11 (Operator console > Audit log as useful as Settings > Audit log). Decision: ED-58
  amendment of 2026-12-11 ([decisions.md](engineering/decisions.md)); verification [AUDIT.md](AUDIT.md) B.87;
  migration 0680 (two indexes on `identity.operator_audit`); contract block `[OPS-AUDIT]` (2 new operations, 343 in
  all; `listOperatorAuditEvents` changed); runbook [operator-console.md](engineering/operator-console.md) section 7;
  founder steps in [m6-checklist.md](acceptance/m6-checklist.md) "Operator audit log".
- **Built:** every operator action in plain words (the 22 actions are an enum of the contract; a test fails when one
  has no words); filters in the address (operator, organisation, action in groups, outcome, dates); the requests of a
  support session in one line ("Support session by ... for ...: 20 requests, 12:41-12:43") that opens to its requests,
  grouped by the API so pages stay exact; a details drawer (plan before / after, reasons, support session and request,
  IP, browser, request id; secrets hidden); Export CSV of the filtered list.
- **Left:** an XLSX export if wanted (not asked for).

### v0.6.7 — also released ✅ (2026-12-11)

- Form labels: optional fields say "(optional)", required ones carry no marker (screen readers still hear
  "required"); no markers on the sign-in pages. The sign-in page no longer links to Delete your account.
- Operator console: one Actions menu (⋯) per organisation row; Support access as one short badge with the details
  in a tooltip and Start support session... in the menu; find an organisation by name, slug or owner email with
  filters (status, plan or lapsed, payment, owner, set-up, support access, created dates), sorting and pages
  (AUDIT B.88); no operator approval of a second Free organisation (plan decision 30, AUDIT B.86).
- One eye on password fields in Edge; the Usage card on Settings > Plan and billing in one shape.

### v0.7.1 — Cashfree and PayU; card or UPI AutoPay chosen before the checkout ✅ (2026-12-14)

- **PayU** (ED-85 phase 2, AUDIT B.96): hosted checkout with standing instructions on cards and UPI AutoPay, the
  return verified with PayU, our pre-debit notification 48 h before each debit (PayU renewals asked 96 h ahead);
  checked against PayU's public test merchant (9 of 9), not yet with the founder's own account.

- **Cashfree** (ED-85 phase 2, AUDIT B.94): Subscriptions with an ON_DEMAND plan (Cashfree holds the mandate, our
  scheduler raises each charge), its checkout in a new tab; built against Cashfree's documented answers, not yet tried
  on its sandbox (no keys). (0.7.2: the paid sign-up now asks for the mobile number Cashfree needs, AUDIT B.97.)
- **Operator console, Organisations:** the status badges line up, Support access shows the level with "until ..."
  under it or "None", "Ends ..." under an invoiced plan; the table fits a 1280-pixel screen.

- **Fixed (founder, Razorpay test mode on 0.7.0):** with "First payment by: Card or UPI" Razorpay Checkout offered cards
  only, because a recurring order without `method` offers cards only and one order cannot carry both. The customer now
  chooses **Pay by card** or **UPI AutoPay** first (Plan and billing, Approve your renewal / Pay now, the paid sign-up
  and Create an organisation), the order carries it; card needs a mobile number; a restricted provider asks nothing.
  API additive (`method`, `payment_methods`); the adapter interface takes `CheckoutRequest.method` for the Cashfree
  and PayU adapters too (AUDIT B.95).

### v0.7.0 — several payment providers, our own billing ✅ (2026-12-14)

- **Decision** (founder 2026-12-14, amends plan decision 33): several payment providers (Razorpay, Stripe, Cashfree,
  PayU) that the operator adds, enables, disables and removes in the operator console, with routing rules (for
  example per currency). Providers **only receive payments**; our system owns plans, prices, subscriptions and
  renewals, grace and dunning, upgrades and downgrades, and the GST tax invoices (our own numbers per financial
  year, CGST+SGST or IGST). Renewals charge the customer's saved card or UPI AutoPay mandate, within the RBI
  e-mandate rules (the provider's pre-debit notice; the customer's approval for a charge above Rs 15,000).
- **Phase 1, released in 0.7.0 (ED-85, plan decision 36, migrations 0780 and 0790, AUDIT B.93):** the
  billing engine (our subscriptions, an hourly renewal job that asks for the debit 48 h ahead, "Approve your renewal"
  7 days ahead above Rs 15,000, retries after 48 h and 72 h, 7 days of grace, then Free limits), GST invoices and
  credit notes with consecutive numbers per financial year (PDF, mailed, downloadable), Billing details on Settings >
  Plan and billing, the operator's Payment providers page (keys encrypted, the authenticator code again, test,
  enable, disable, remove) and routing rules, Razorpay reworked to recurring payments (no Razorpay Subscriptions), a
  fake provider for tests. Verified against Razorpay test mode (10 of 10).
- **Next (phase 2, 0.7.x):** ~~Cashfree~~ **built** (0.7.1: Subscriptions with an ON_DEMAND plan, we raise
  every charge; checked against recorded fixtures and a fake Cashfree, not yet against the sandbox: FOUNDER-TODO);
  ~~PayU~~ **built** (0.7.1, AUDIT B.96: hosted checkout by a form POST with the hash made on the server,
  the browser's return verified with PayU (`verify_payment`), standing instructions on cards and UPI AutoPay, our
  pre-debit notification then the debit 48 h before the renewal date, webhooks, refunds, revoke; checked against
  PayU's test environment with its public test merchant (9 of 9), the founder's own test account and a payment by hand
  still to do); the Stripe adapter; moving saved payment methods off a disabled provider; ~~an operator Refund
  action with its credit note~~ **built** (0.7.2, AUDIT B.97).

### 0.8.12 — Bengali, the seventh language 🟡 (2026-12-23)

- **Built** (founder 2026-12-22; ED-106, AUDIT B.149; migration 1040; design
  [2026-12-22-bengali-language-design.md](superpowers/specs/2026-12-22-bengali-language-design.md)): Bengali (বাংলা, `bn`)
  everywhere the other five languages are: the web app, the e-mails, notifications, invoice and credit note texts, the
  phone app with its iOS permission texts, the public website (`/bn/`, with the legal drafts) and the documentation site's
  menus, as machine drafts with a [glossary](translations/glossary-bn.md). Beta, and off in the app until the operator
  ticks **Offered** on the **Languages** page; the website's and the documentation site's Bengali pages go live with the
  deploy, with the beta note. **Latin digits (0-9) in every Bengali date and number** through one helper (`intlLocale`,
  `-u-nu-latn`); typed Bengali digits are read as 0-9; the phone converts the output again (Hermes). Regional formats
  `bn-IN` and `bn-BD`; English (India) stays the default for India. Invoice PDFs embed **Noto Sans Bengali**, checked
  against Chrome. The language enums of the contract gain `bn` (additive). Paddle's checkout shows English for Bengali.
  Hindi's plural fallback for fractions below 1 fixed on the way.
- **Not checked yet:** a native Bengali reader (every text is a machine draft; the agents' open wording choices are in
  ED-106 and FOUNDER-TODO); Latin digits on a real phone; names typed in Bengali on an invoice (fontkit misplaces ra-phala
  after a conjunct and u-kar under a stacked conjunct).
- **Next:** the founder ticks **Offered** for Bengali on the deploy day and finds a native Bengali reviewer 👤; then
  untick **Beta**.

### 0.8.11 — Sign in with Google and Microsoft in the phone app 🟡 (2026-12-22)

- **Built** (founder 2026-12-22; ED-105, AUDIT B.148; V1-REMAINING A8; branch `mobile-federated-signin`): the buttons on
  the phone's sign-in screen for the providers the service offers; the provider's page in the system's browser window
  (`expo-web-browser`), the website's callback page hands the answer to the app, three new public API operations, the
  same checks as the website's plus one use of a flow; the code step and the organisation choice as after the password.
  No sign-up or linking on the phone. No migration; nothing new to register.
- **Not checked yet:** real Google and Microsoft accounts on a real phone (the founder's test with the website's, FOUNDER-TODO);
  in Expo Go on Android the window cannot come back to the app (a development build or the store app can).

### 0.8.10 — a small shared Coolify server for the testers ✅ (2026-12-22)

- **Built** (founder 2026-12-21; ED-104, AUDIT B.145; branch `small-server`): compose files that only download images, limits of
  3.9 GiB in all (about 2 GiB in use), the web, site, docs and database images published by CI, `SEARCH_NOINDEX`, and
  the steps in [deploy-coolify.md](engineering/runbooks/deploy-coolify.md) section 17. Two faults of the Coolify set-up
  fixed on the way: the network shared with other projects, and the virus scanner's daily update.
- **Not checked yet:** the real server and Coolify itself, the publish jobs on GitHub.
- **Next:** the founder's steps in [FOUNDER-TODO.md](FOUNDER-TODO.md).
- **Fixed after the first run on `main`** (AUDIT B.146; branch `publish-and-db-image`): the web and site images had not
  been uploaded (cause not readable without the job logs); the uploads are now retried, explained and checked. The
  database image has no fixable serious finding left (95 before) and CI scans it like the others; the same PostgreSQL
  18.7 and pgBackRest 2.60.1, so the test server's backups stay readable (tested: a backup made by the running image,
  restored by the new one). Moving the test server's database to it: section 17, "A new database image".

### 0.8.9 — Settings in the operator console, step 2: Storage ✅ (2026-12-21)

- **Done** (ED-102, AUDIT B.140, [operator-console.md](engineering/operator-console.md) section 7d): the bucket of the
  customers' files, R2 or S3, saved as a draft, tested by the server and by the operator's browser, refused when files
  would be missing; every process, job and command follows it, and so does the web server's security policy. The founder
  chose "keys only": a developer copies the files ([move-files.md](engineering/runbooks/move-files.md)). Migration 1020.
- **Not checked yet:** real R2 and S3 accounts, the runbook's `rclone` commands, a native review of the new texts in five
  languages.

### 0.8.9 — the operator's logo and tab icon in the console and on an iPhone's home screen (2026-12-21)

- **Done** (founder 2026-12-21; AUDIT B.141, B.142, B.144): the tab icon stays after a reload; the operator console shows the
  logo and the icon, at once after saving; an upload of the icon also makes the one for an iPhone's home screen.
- **To do by the founder:** upload the tab icon once more after the release, and look at it on a real iPhone.

### 0.8.9 — the operator's logo and tab icon on the website and the documentation site (2026-12-21)

- **Done** (founder 2026-12-21; ED-103, AUDIT B.143): the two sites' servers ask the API for the logo and the tab icon of
  Settings > Branding and serve them; the name Axemtra stays next to the logo, on phones too.
- **Not checked yet:** on the real server behind Coolify; Firefox and Safari.

### 0.8.8 — renewals and unfinished sign-ups run on the scheduler ✅ (2026-12-21)

- **Fixed** (AUDIT B.139, ED-61 amended by the founder): the two billing jobs failed every time in the real scheduler
  process, which had no connection for the billing rows. It has one now, required at start; a test runs both jobs in the
  scheduler role. The name Axemtra stays next to an uploaded logo.
- **Not checked yet:** a renewal with a real payment provider.

### 0.8.8 — Settings in the operator console, step 1 ✅ (2026-12-21)

- **Done** (ED-101, AUDIT B.137, [operator-console.md](engineering/operator-console.md) section 7c): the tabs Email,
  Branding and General, stored encrypted where secret, read by the api, the worker and the scheduler within about a
  minute; the support address and the logo at run time in the web app (the address in the phone app too). Migration 1000.
- **Not checked yet:** a real mail provider, the logo in real mail clients (Gmail, Outlook), real Google and Microsoft
  keys entered in the console, a real phone, a native review of the new texts in five languages.
- **Next:** step 2, Storage (R2 or S3 from the console, with the move of the files), its own design. (Built in 0.8.9,
  above; the founder chose to leave the move to a developer.)

### 0.8.8 — the operator console's side panel ✅ (2026-12-21)

- **Done** (AUDIT B.136, founder request): the console's eight sections moved from the top row to a side panel like the
  app's; collapsible, a drawer on phones.

### 0.8.7 — the product name Axemtra, the domain axemtra.com ✅ (2026-12-18)

- **Done** (ED-100, AUDIT B.134): the client changed the name again the same day, before anything was pushed: every
  place below that said Trackora now says **Axemtra** (French « d'Axemtra », English "an Axemtra label"); the real
  addresses replace the placeholders (website `axemtra.com`, app and API `app.axemtra.com`, docs `docs.axemtra.com`,
  status `status.axemtra.com`, only `support@` and `noreply@axemtra.com`; one R2 bucket `axemtra`, folders `tenants/` and `db-backups/`, B.135); the Postman file is
  `axemtra.postman_collection.json`; the store id is `com.axemtra.app` (founder 2026-12-18; permanent after the first
  upload). Branch `axemtra`.
- **Waiting for the founder:** a trademark search (the lawyer), the domain bought or confirmed in the company's name,
  DNS at Cloudflare, the mailboxes.

### 0.8.7 — the product name Trackora (superseded the same day by Axemtra, above)

- **Done** (ED-100, AUDIT B.133): every place a customer, reviewer or visitor sees the name says **Trackora** instead
  of "Asset Tracker": web app and phone app in six languages, mails, invoices, credit notes, labels, checkout, the
  authenticator issuer, push, webhooks' user agent, the website and docs site defaults, guides, developer docs, the
  contract's title and the Postman collection. "Trackrova" (an earlier draft) is gone. Internal names stay
  `assettracker`. Branch `trackora`.
- **Waiting for the founder:** trademark search, the domain, the store names, and the bundle id / Android package
  (proposal `com.trackora.app`, permanent once in a store).

### 0.8.7 — Sign in with Google and Sign in with Microsoft 🟡 (2026-12-18)

- **Built** (M4-SHA-01 for the Cloud, ED-98, AUDIT B.130; migration 0980): OpenID Connect with PKCE, state and nonce,
  the ID token checked on the server against the provider's keys; Google by `sub` (email trusted only when verified),
  Microsoft multi-tenant by `tid:oid` (email trusted only with `xms_edov`). A verified email links at the first
  sign-in; Account > Security links (with the password) and unlinks; our two-step verification is still asked; sign-up
  with a verified email sends no mail but still asks a password and the Terms. Web buttons only for the providers
  switched on. Tested against a stand-in provider; branch `social-signin`.
- **Waiting for the founder:** the Google Cloud and Microsoft Entra registrations and their keys (FOUNDER-TODO
  section 4); then a check with real accounts on staging.
- **Not built:** ~~the phone's buttons (needs `expo-auth-session`)~~ (built since, released in 0.8.11: ED-105), an
  organisation's "only Google / Microsoft" rule, the operator-console form for the keys.

### 0.8.7 — leftovers of 0.8.6: the Terms for an old sign-up, the browser tests ✅ (2026-12-18)

- **Closes** the last way to get a login without a Terms acceptance (AUDIT B.131, lawyer brief F-6): a sign-up started
  before 0.8.5 (or before the texts changed) now asks for the box on **Create your organisation** before it creates or
  joins (`422` at `/accept_terms` without it, nothing created). Existing logins without an acceptance are not asked
  at sign-in: a question for the lawyer (lawyer brief section 7). Branch `leftovers`.
- **Checked:** the guide screenshots (none shows a screen that 0.8.5/0.8.6 changed), the web app's mock Playwright
  suite, the website's and docs site's Playwright suites, and the API e2e with the S3 (MinIO) and ClamAV variants
  (AUDIT B.131).

### 0.8.6 — invited people agree to the Terms of Service and the Privacy policy ✅ (2026-12-17)

- **Finishes** lawyer brief F-6 (AUDIT B.125): the invitation email links the Terms of Service and the Privacy policy
  (in the email's language), the accept-invitation page has the sign-up's required checkbox, and
  `POST /v1/auth/invitations/accept` refuses without `accept_terms: true` and keeps the time and `LEGAL_TERMS_VERSION`
  on the login like a sign-up. Not asked: a person with a login joining or creating another organisation inside the
  app (answered below, B.129), and the App Review demo account (question for the founder in B.125).

### 0.8.6 — the Terms carried to a signed-in person's new organisation ✅ (2026-12-18)

- **Answers** B.125's open question (founder decision 2026-12-18; AUDIT B.129): creating an organisation or joining
  one from the user menu copies the person's acceptance of the Terms of Service and the Privacy policy in force (from
  any of their logins, with its own time) to the new login; when they have none of the current version the dialog
  shows the Terms box and the API refuses without `accept_terms: true` (`422`, nothing created, paid for or used up).
  The audit entry says `carried` or `accepted`. Branch `terms-carry`.

### 0.8.6 — the server set-up for Coolify 🟡 (2026-12-17)

- **Story:** F-16 / M6-INF-03 in its Coolify form (plan decision 35), M4-CLD-01's production configuration (ED-97,
  AUDIT B.126). Branch `coolify`.
- **Built:** `deploy/coolify/docker-compose.yml` (pgbouncer, clamav, migrate, api, worker, scheduler, web, site,
  docs; routing by Traefik labels for `app.<domain>`, `<domain>`, `docs.<domain>`; every setting from the
  environment; no secret in a file, no port published; locked-down containers; limits for 4 vCPU / 8 GB),
  `deploy/coolify/.env.example`, the website and docs images, the runbook
  [deploy-coolify.md](engineering/runbooks/deploy-coolify.md), `deploy/coolify/local-test.sh` and `smoke.sh`.
- **Decided:** the web edge is our own image (ED-92 decision 2, as recommended); our own PgBouncer in front of the
  managed database; `files.<domain>` waits (R2's signed links need its own address).
- **Tested:** locally, the whole file with stand-ins (PostgreSQL, MinIO, Mailpit, Traefik) and fake domains: health,
  readiness, the three sites' headers and CSP, a full sign-up through the app's address, the containers non-root and
  read-only (AUDIT B.126).
- **Founder:** the server, R2, the SMTP provider and the domain (FOUNDER-TODO "Set up the Cloud server"); then the
  first deploy together.

### 0.8.6 — the database on the Coolify server 🟡 (2026-12-18)

- **Decided** (founder 2026-12-18): "Database: on the server itself for now; we will think later about a managed
  database." ED-97 amended, AUDIT B.128. Branch `coolify-db`.
- **Built:** `deploy/coolify/database.yml`, the database as its own Coolify resource (PostgreSQL 18 with pgBackRest,
  read-only, as `postgres`, only the five application roles over the network, roles made on the first start, WAL to R2
  every minute, nightly full backup and logical dump, midday differential as Coolify scheduled tasks);
  `deploy/coolify/db-restore.sh` (the server's restore, timed); the runbook's server size (8 vCPU / 16 GB / 320 GB
  recommended), section 5 (the database), section 12 (restore and what to watch), section 16 (a managed database
  later).
- **Tested:** locally with the production database file itself: a full backup, the database's volume deleted,
  `db-restore.sh` into a new volume: the database back in 19.2 s, the app answering in 50.2 s, the change made after
  the backup still there (only the WAL had it), `smoke.sh` passing before and after (AUDIT B.128).
- **Founder:** the 8 vCPU / 16 GB server and the second R2 bucket for the backups (FOUNDER-TODO); then the first
  deploy and the timed restore on the real server before the first pilot customer.

### 0.8.5 — privacy fixes: retention periods, Terms acceptance, erasure from the web app, the New sign-in email 🟡 (2026-12-17)

- **Fixes** the lawyer brief's product gaps F-1, F-2, F-3, F-6, F-7, F-8 and F-9 (ED-93, migration 0880, verification
  [AUDIT.md](AUDIT.md) B.121). 🟡 because every retention period is a proposal for the lawyer to confirm.
- **Retention periods** for what was kept forever (each an environment variable): ended sessions 90 days, security log
  12 months, operator audit 24 months (purge, erasure and billing records kept), notifications 12 months, Contact
  support messages 24 months after the last change, ended sign-ups 30 days (now a scheduled sweep, not 1 in 100
  sign-ups). Daily, as the retention role, batched, each batch audited. Request logs: 30 days in the Cloud set-up
  ([runbook](engineering/runbooks/request-log-retention.md)).
- **Terms and Privacy acceptance** at sign-up (a required checkbox; the API refuses without it and keeps the time and
  `LEGAL_TERMS_VERSION`; in the data export). Links on the sign-in page, the Help page and the account menu.
- **Erase** on the page of a person without a login, for Administrators (the same erasure as `person:erase`, run by the
  scheduler within minutes). Erasure now also clears the sign-up email and the other copies of the address; a test
  searches the whole database for it.
- **New sign-in email** from a device not seen in 90 days (a device cookie on the web, the phone's device id), never at
  the first sign-in or for support sessions, at most 3 an hour.
- **Left:** the lawyer's answers on the periods, the device cookie and re-acceptance for existing accounts (brief
  section 7, questions 6, 14, 15); ~~invitation emails do not yet link the Terms (F-6 remainder)~~ done in 0.8.6
  (AUDIT B.125).

### 0.8.5 — the lawyer's pack: data inventory, subprocessors, security page, incident response, support process 🟡 (2026-12-16)

- **Stories:** M4-CLD-03 (DPDP), M6-SEC-04 (compliance pack), M6-GTM-02 (support process): **drafts ready**, nothing
  ticked; verification [AUDIT.md](AUDIT.md) B.120. Documentation only, no code change.
- **Written** in [docs/legal/](legal/lawyer-brief.md), each marked as a draft for the lawyer: the brief (product,
  roles, documents needed, the product rules the Terms must state, 17 discrepancies between the website's privacy,
  terms and security drafts and the code, 10 product gaps, questions for the lawyer and the founder); the personal data
  inventory checked against the code and migrations (fields, roles, storage, retention and the exact deletion
  mechanisms, phone permissions, cookies and browser storage by name); the subprocessor list (chosen, proposed,
  built); a customer-facing Security page draft claiming only what is built; the incident-response plan (legal
  deadlines to confirm); the support process (response targets as a proposal).
- **Left:** the lawyer's texts (👤 F-11, F-31); the founder's answers in the brief's section 8; the product gaps the
  texts depend on (sign-up acceptance and links F-6, retention for sessions, security events, sign-ups F-1/F-2, the
  organisation purge rule F-4), built once the lawyer has decided.

### 0.8.5 — backups, the timed restore drill and monitoring 🟡 (2026-12-17)

- **Stories:** M6-MON-03 (backups and the timed restore drill, done locally), M6-MON-01 (error tracking, health
  checks, metrics; the accounts wait on F-22), M6-MON-02 (alert rules and runbooks; on-call, status page and synthetic
  checks wait on F-22), M6-TOPS-02 (the single-organisation restore path; cancel and purge planned below). Verification
  [AUDIT.md](AUDIT.md) B.117; [monitoring.md](engineering/monitoring.md);
  [backup-and-restore.md](engineering/runbooks/backup-and-restore.md).
- **Backups:** pgBackRest 2.60.1 on the PostgreSQL 18 image (`docker/backup/`): WAL archived at least every minute and a
  nightly full backup to an S3-compatible bucket (R2 in production, a local MinIO in the overlay), encrypted before
  upload, 35 days of point-in-time recovery, a nightly encrypted `pg_dump`, backup metrics and a heartbeat ping.
- **The drill** (`scripts/backup/restore-drill.sh`, own compose project): seed, back up, write more, restore the latest
  state and a point in time into fresh volumes, compare every table's rows and checksum and every role, policy and
  grant, migrations clean, the api signed in on the restored database, one organisation from a side server through
  `tenant:export`, the logical dump restored; the measured timings are in the runbook (section 7).
- **Monitoring:** error tracking for api, worker, scheduler, web and phone to a Sentry-compatible DSN (GlitchTip), off
  when empty, personal data scrubbed; `/status` on the internal ops port (database through PgBouncer, sign-in
  database, jobs and the worker's last job, storage, mail); the public probes no longer show error messages; new
  gauges; 26 alert rules (promtool-tested); eight runbooks.
- **Organisation lifecycle (M6-TOPS-02), the plan for what is left:** suspend and reactivate exist (operator console,
  `403 tenant-inactive`, data kept). Still to build: (1) a **cancelled** state with `cancelled_at` and `purge_after`
  on `identity.tenant_directory` (expand migration; the retention window 30 days by default, an operator may extend
  it); (2) the operator's **Cancel organisation** and **Undo cancel** actions (contract through `gen.mjs`, six
  languages, audited, sign-in refused as for suspended); (3) a daily scheduler job that purges organisations past
  `purge_after` through the existing `purgeTenant` (role `app_retention`: rows, files in storage, search and cache
  entries) with an operator audit entry and a tombstone row; (4) notice mails to the Administrators at cancel and 7
  days before the purge, with a data export offered (the archive `tenant:export` writes); (5) e2e tests for cancel,
  undo, the purge after the window and nothing purged before it.
- **Left (👤):** the R2 bucket, its keys and the encryption passphrase kept outside the server; the production
  server's overlay switched on and the first drill there; GlitchTip and Grafana Cloud accounts (F-22), the on-call
  route, the status page.

### 0.8.5 — usage and errors per organisation ✅ (2026-12-17)

- **Story:** M6-TOPS-03, the last open item "per-tenant usage and error views to find noisy tenants" (ED-96, AUDIT
  B.124, migration 0940).
- **Recording:** in memory per process (api, worker, scheduler), flushed every minute through the operator pool into
  `identity.tenant_usage_hourly` (one row per organisation and UTC hour; requests, 4xx, 5xx, 429, total time, a
  12-bucket latency histogram, the 25 costliest route patterns, jobs per queue); a daily rollup keeps 13 months, the
  hours 30 days; a summary for the list every 5 minutes. No personal data.
- **Console:** the **Usage** page (busiest organisations; one organisation's charts, routes, jobs, imports and
  exports, size), the **Usage (24 h)** column, sort and filter of Organisations, in six languages.
- **API:** `GET /v1/operator/organisations/{id}/usage` (audited), the `usage` filter and the usage sorts of
  `GET /v1/operator/organisations`.
- **Overhead:** about 0.45 µs per request; a flush of 200 organisation-hours about 15 to 18 ms.
- **Next:** read the numbers after the Cloud launch and decide quotas or alerts per organisation from them.

### 0.8.5 — phone notifications and the App Review demo organisation 🟡 (2026-12-17)

- **Stories:** M6-MOBL-03 (push notifications, Should, Cloud only) and M6-MOBL-01 (App Review demo tenant); ED-95,
  AUDIT B.123.
- **Phone notifications:** Me > Notifications on this phone (off by default, the permission asked only when turned
  on); the token stored encrypted per sign-in (`/v1/auth/push-device`) and deleted with it; the worker sends through
  Expo's push service in batches of 100 with retries and receipt checks; generic text, ids only; a tap opens the
  asset card. A **Phone** column in Notification settings (web) chooses the events. Off unless `PUSH_ENABLED=true`.
- **App Review demo organisation:** `cli demo:review-tenant` creates and resets it (fake data, Pro, one reviewer
  login without two-step verification that cannot leave the organisation, manage users or touch the plan); a printable
  reviewer sheet; a nightly reset option; the reviewer notes for Apple and Google in
  [store-readiness.md](engineering/store-readiness.md).
- **Not verified:** real delivery to a phone (needs an EAS build, so an Expo account; Expo Go on Android cannot receive
  remote notifications since SDK 53). Everything up to Expo's push service is tested against a fake of it.
- **Founder:** the Expo account and the EAS project, FCM and APNs credentials, `EXPO_ACCESS_TOKEN`, then
  `PUSH_ENABLED=true`; create the review organisation on Cloud and put the reviewer email and password in App Store
  Connect and Play Console (FOUNDER-TODO).

### 0.8.5 — security hardening ✅ (2026-12-17)

- **Story:** M6-SEC-03 (DAST, WAF and hardening), the parts that need no outside account (ED-92, AUDIT B.119).
- **Content Security Policy, enforcing:** each page of the web app, the website and the docs carries its own script
  policy (built with the page: `'self'`, the page's script hashes and, in the app, the payment providers' script
  hosts); the servers send `default-src 'none'` and the rest. Every test run fails on a blocked script or request.
- **Containers:** migrate, api, worker, scheduler and the new production web image run read-only, without Linux
  capabilities, with `no-new-privileges`, as `node`; the compose smoke test checks it.
- **DAST:** `scripts/ci/dast.sh` and the nightly `DAST` workflow (OWASP ZAP baseline and API scan). Found and fixed:
  Snipe-IT Test connection and Billing details answered 500 for a token with a line break and a NUL character.
- **ASVS L2:** re-walked; the remaining gaps with owners in security-review-2026-12.md section 4.
- **Founder:** open each real payment checkout once under the new policy and send any console message (FOUNDER-TODO);
  choose the Cloud web edge (ED-92). **Done 2026-12-17:** the production web image, as recommended (ED-97).
- **Next:** DAST against staging, the WAF and bot control at the Cloud edge (M6-SEC-03).

### 0.8.5 — cancelling an organisation, the storage clean-up (off) ✅ (2026-12-17)

- **Stories:** M6-TOPS-02 (tenant lifecycle: cancel, retention window, purge) and M6-TOPS-05 (the storage clean-up
  after 12 months over the plan); ED-94, AUDIT B.122, migrations 0890 and 0895.
- **Cancel organisation:** operator console Actions > **Cancel organisation...** (reason, 7-365 days, default 30),
  **Undo cancel...**, **Legal hold...**, all audited. A cancelled organisation is refused like a suspended one, its
  data kept; its Administrators are emailed (six languages) at once and 7 days before the deletion, with the day and
  how to get their data (support exports it with `tenant:export`). The scheduler's daily `tenant.lifecycle` job
  deletes it after the window with a tombstone without personal data; a legal hold stops every deletion. Runbook
  [organisation-lifecycle.md](engineering/runbooks/organisation-lifecycle.md); guide 13 "If your organisation was
  cancelled".
- **Storage clean-up:** built exactly to the M6-TOPS-05 rules and **switched off** (`STORAGE_CLEANUP_ENABLED=false`);
  with it off nothing is warned about or removed. Guide 21 "After 12 months over the limit".
- **Founder / lawyer:** the 30-day window, the tombstone kept indefinitely and the clean-up rule are **to confirm with
  the lawyer** (F-11, lawyer-brief.md); switch the clean-up on only once the Terms state it; data after cancelling by
  support or an export-only sign-in; whether pictures may be removed (ED-94 questions).

### v0.8.3 — the documentation site ✅ (2026-12-16)

- **Story:** M6-GTM-01 (public docs and pricing), second part: the developer docs published at launch (ED-76), the
  founder's request of 2026-12-16. Decision [ADR 0013](adr/0013-documentation-site.md); verification
  [AUDIT.md](AUDIT.md) B.113.
- **Built:** `apps/docs`, a Next.js static export for `docs.<domain>` (settings `apps/docs/docs.config.ts`,
  `NEXT_PUBLIC_DOCS_*`): the 27 customer guides by topic, the 11 developer pages (a new **Rate limits** page), the API
  reference (Redoc over the public contract, 332 operations, curl samples, no "Try it"), a static list of every
  operation, the customer changelog (`docs/guides/changelog.md`, kept by the release steps), the Postman collection
  and the contract to download, Pagefind search (`/`, Ctrl K), six languages for the menus (Arabic right to left; the
  pages English with a note), light and dark, 375 px, axe-clean, sitemap, robots, Open Graph, 404. Read from `docs/`
  at build time; a unit test renders every page and checks every internal link and anchor.
- **Links:** the website (`NEXT_PUBLIC_SITE_DOCS_URL`: "Docs" in the header and footer, guide links, `/help/...`
  forwarding), the web Help page (`NEXT_PUBLIC_DOCS_URL`) and the phone's Help and support (`EXPO_PUBLIC_DOCS_URL`,
  `CLOUD_DOCS_URL`) lead to it once set; empty, they keep the website's `/help/`.
- **Run:** `pnpm --filter @assettracker/docs dev` (http://localhost:3006), or `build` then `serve`.
- **Left:** the docs subdomain and its DNS record (👤 with the domain, F-03 / F-25), hosting (a static site behind the
  edge on Coolify, ADR 0013), the founder's yes to leaving the operator console out, reviewed translations of the
  guides.

### v0.8.3 — the customer's location from evidence ✅ (2026-12-16)

- **Founder decision 2026-12-16 (AUDIT B.114, ED-88 amendment, migration 0860):** the typed billing country is not
  enough evidence. Each payment records the billing country, the client IP address's country at checkout (offline
  DB-IP Lite, `IP_COUNTRY_DB`, `scripts/ops/ip-country-update.mjs` monthly) and the card's country the provider
  reports. An Indian card or UPI pays in rupees with GST: a payment in another currency from a customer the evidence
  places in India is refunded in full, nothing activated or invoiced (`409 payment-location-mismatch`, the plan page
  says to set India and pay again); a card from abroad stays an export. A saved Indian card on a non-INR plan is never
  charged: the renewal waits for the customer's approval, with the reason in the mail. The evidence is kept with the
  payment and the invoice; the console's Payments... shows refused payments and each payment's location, the Sign-ups
  page counts the mismatches.
- **Founder:** the chartered accountant to confirm the rule; the monthly DB-IP download and `IP_COUNTRY_DB` on the
  servers (attribution "IP Geolocation by DB-IP" in the README); check the console's location mismatches monthly.

### v0.8.2 — Arabic, the security reviews' fixes, payers outside India ✅ (2026-12-16)

- **Step 3 of the international plan, part 1 (AUDIT B.106):** the web app, the website and the phone app mirror for a
  right-to-left language (logical directions everywhere, 243 web and website utilities converted and 46 phone style
  keys; Radix `DirectionProvider`; mirrored directional icons; the phone switches `I18nManager` and restarts once);
  the invoice PDFs embed Noto Sans Arabic with bidi reordering and a mirrored page; a CI check refuses physical
  directions. Tested with the English texts as a stand-in (mock Playwright `rtl.spec.ts`, screenshots reviewed).
- **Step 3, part 2: Arabic (beta, AUDIT B.108):** a complete first draft in Modern Standard Arabic of the web app
  (6,465 texts), the e-mails (108), notifications (135), the invoice PDF (27), the phone app (1,338 and its iOS
  permission texts) and the website (403, pages under `/ar/`), with the six Arabic plural forms and the
  [glossary](translations/glossary-ar.md); 0 problems in every catalogue check. Before it: the English leftovers of
  B.107 (plural notification bodies, the support session's level and end, sizes and fallbacks per recipient, whole
  sentences for the audit retention texts, plan sizes in the reader's locale), in all four translations. Fixed after
  the screenshots: cut-off English names in Arabic rows, "$US" amounts, an English address line on an Arabic invoice.
- **Payers outside India (AUDIT B.112, ED-88 amendment):** the plan page says which currency and why (billing
  country, default country, or the INR fallback), the GST sentence only for INR prices ("Prices are before tax." in
  another currency), UPI AutoPay only in INR (`method: upi` refused outside it), Billing details states the GST rule
  of 2026-12-15; each payment provider has **Currencies accepted** (INR by default; Cashfree and PayU INR only;
  Razorpay others by card with International payments), a checkout is offered only the providers that take its
  currency, "no way to pay in USD online yet" when none does, warnings on the availability list. In six languages.
  **Founder:** tick USD (and the other currencies you price) under Razorpay's Currencies accepted after activating
  International payments, or USD payers have no payment option.
- **Security review: tenant isolation (AUDIT B.111, migration 0850):** a location administrator no longer receives
  organisation-only notifications (a paused webhook's address, plan notices, support sessions, deleted accounts; the
  webhook notice names the host only); an API key or the phone app can no longer grant or revoke support access;
  `operator:reset` ends the operator's support sessions and a support session needs an active operator. Open for the
  founder: a separate origin for the operator console (the CSP `script-src`, SR-16, is in place since 2026-12-17).
- **Next:** the phone's reload and mirrored screens on a real Android and iPhone 👤; a native Arabic reviewer 👤;
  then the operator switches Arabic on as beta.

### v0.8.1 — four languages, live website prices, payments security fixes ✅ (2026-12-15)

- **Step 2 of the international plan:** Hindi, Spanish, French and German as machine drafts (beta) in the web app,
  the phone, the e-mails, the notifications and the invoices, each with a glossary for its reviewer; offered once the
  operator switches a language on (console > Languages). The phone shows the server's language, else English.
- **The public website** in the five languages (beta note, `hreflang`, sitemap) with **live prices** from the
  console's Prices page in the visitor's currency (`GET /v1/public/prices`, AUDIT B.105).
- **Hindi invoices:** the PDFs embed Noto Sans and Noto Sans Devanagari (AUDIT B.102).
- **Payments security review fixes** (AUDIT B.103, migration 0840): a refunded, abandoned paid checkout can no longer
  create a paid organisation; unsigned webhook bodies are not stored and the public payment routes are rate-limited;
  cancel near a renewal stops or refunds the debit; earlier orders are kept; cancelled mandates stay cancelled; a
  provider's mode change needs the authenticator code; unpaid checkouts expire; only captured Razorpay payments count.
  **GST:** an Indian card or UPI always pays GST; only a foreign card is an export (founder decision 2026-12-15).
- **Account > Preferences:** language, regional format and time zone moved out of Security.
- **Tests:** the intermittent API e2e failures fixed at their causes (AUDIT B.104).
- **Next:** step 3 (Arabic, right to left); native reviews of the four drafts (FOUNDER-TODO); small follow-ups: amounts
  typed with a decimal comma, about 20 English text fixes found by the translators.

### v0.8.0 — international foundations (step 1) ✅ (2026-12-15)

- **Decision** (founder 2026-12-15, plan decision 37): sold worldwide. Languages English, Hindi, Spanish, French,
  German and Arabic; a price list per currency in the operator console; the customer chooses the payment provider
  from those enabled for their country; outside India a Merchant of Record (Paddle first) sells and handles the local
  taxes, in India our GST billing stays. The full plan and its order: [INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md).
- **Next:** step 2: Hindi, Spanish, French and German (machine draft, marked beta until a native speaker reviews it).
- **Part A (ED-86, AUDIT B.100, migration 0815):** the organisation's country, first day of the week and financial year
  start (defaults from the country; This/Last financial year in Reports, depreciated this financial year), new
  organisations' currency from their country, billing details for any country (the country's address shape, 12 tax
  ID kinds; India unchanged), the operator's country and paying-country columns and filters. Guide 27.
- **Part C (ED-88, AUDIT B.99, migration 0798):** prices per plan, period and currency in the operator console (INR
  seeded; an increase reaches existing subscriptions after a 30-day notice), the currency of the paying country,
  the availability list and **Pay with**: the customer chooses the payment provider. USD, EUR and GBP prices accepted
  as proposed by the founder 2026-12-15 (to be entered in the console).
- **Part D (AUDIT B.98):** the phone's texts in message files. An i18n system in
  `apps/mobile/src/i18n` (the web's design; English fallback, plural forms, `Intl` dates and numbers in the
  person's locale), about 1,175 English texts in 17 area files, the lint fails on words in the code or an unknown key;
  the language from `Me`'s `effective_language` / `effective_locale` once the API sends them, else the phone's.
  English only; the native permission texts stay English until step 2
  ([engineering/translations-mobile.md](engineering/translations-mobile.md)).
- **Part B (ED-87, AUDIT B.101):** the organisation's language and regional format
  (Settings > Organisation, the set-up guide; new organisations from the browser, existing ones English and en-IN),
  each person's own (Account > Preferences since 0.8.1, `PATCH /v1/auth/me`), `effective_language` / `effective_locale` in `Me` (for
  the phone app too), the public `GET /v1/languages` and the operator console's **Languages** (switch a language on,
  mark it beta; only English on), the web's catalogue loading with English fallback and `<html lang dir>`, the language
  list on the sign-in and sign-up pages, every mail, notification and GST invoice PDF through a language lookup with
  dates and amounts in the recipient's format, imports starting from the organisation's date and number format with
  an unambiguous preview, CSV exports in the regional format or ISO, and the CI check of translation catalogues
  (`scripts/ci/i18n-check.mjs`). Migration 0830. Guide 28; translator's guide `docs/engineering/translations.md`.

### v0.7.2 — payment follow-ups ✅ (2026-12-15)

- The paid sign-up and Create an organisation ask for the payer's mobile number whenever the routed provider needs it
  (Cashfree, PayU; Razorpay for a card); `phone_required` in the API (AUDIT B.97).
- The operator console's **Payments...** and **Refund...** (full or partial, reason, authenticator code; through the
  provider that took the payment; GST credit note; idempotent; the plan unchanged), migration 0795 (AUDIT B.97).
- Warnings on the payment routing rules (never used, disabled provider, currency without prices, INR not covered).
- The API e2e conformance reader accepts a redirect-only operation's 3xx (AUDIT B.96).

### 0.8.13 (unreleased) — the sales demo organisation 🟡 (2026-12-24)

- **Founder request:** an organisation on the live service, full of made-up data, to show prospective customers, with a
  button that puts it back. ED-110, AUDIT B.153.
- **Built:** `demo:sales-tenant` (create, reset, new password), the operator console's **Demo** badge and **Reset demo
  data** (run by the scheduler), payments and irreversible actions refused inside the demo, mail only to the Owner's
  address. [Guide 32](guides/32-sales-demo-organisation.md), [runbook](engineering/runbooks/sales-demo.md).
- **Not verified:** not run on the live server or with a real mail provider; the new texts in six languages unread.
- **Founder:** create it on app.axemtra.com and turn on two-step sign-in (FOUNDER-TODO).

## 4. Waiting on the founder 👤

Everything in one list, in plain words and grouped by when it is needed: [FOUNDER-TODO.md](FOUNDER-TODO.md).

**Decisions / sign-offs**

- [ ] ADRs still marked PROPOSED: 0003 (module boundaries & API conventions), 0004 (platform services),
      0005 (asset registry), 0006 (files & scanning), 0007 (labels), 0008 (accessories & consumables),
      0009 (repairs, notifications, views, export), 0011 (loaner pools), 0012 (mobile authentication). ADR 0001 and 0002 are accepted.
- [ ] Snipe-IT importer (0.5.2, ED-71, B.69): run the M5 checklist section 0.5.2 against a real or demo Snipe-IT (then the nightly dockerised bench is built; two instances in one organisation share the `snipeit` source, accepted 2026-12-08).
- [ ] M5 acceptance (M5-UX-01): the [M5 checklist](acceptance/m5-checklist.md) sections 0.5.3 (Reports, the Reports
      overview, the dashboard), 0.5.4 (the audit log; webhooks with webhook.site or a local receiver) and 0.5.5 (API keys,
      rate limits, the developer docs and the Postman collection).
- [ ] Audit log retention (ED-73): keep 36 months for everyone during the beta; in M6 the plan sets the maximum (Free 1,
      Starter 12, Pro 36 months, Enterprise custom). Built as recommended; confirm or change.
- [ ] Plan limits (ED-81), built as recommended: storage Free 1 GB / Starter 10 GB / Pro 50 GB / Enterprise by
      agreement, exports never count; the plan's audit retention with 30 days' notice before a shorter one (existing
      Free and Starter organisations get it from 0.6.6: set the design partners' plans first); import and export quotas;
      paid but unfinished sign-ups refunded automatically after 7 days. Confirm or change (ED-81 questions 1-8).
- [ ] Webhooks (ED-74), built as recommended: events are skipped while an endpoint is paused; auto-pause after 50
      failures in a row; https only; the delivery log keeps 3 months; the body is the record when sent; Administrators only.
- [ ] API keys and rate limits (ED-75), built as recommended: the limit is counted in PostgreSQL (no Redis); people on
      the web and phone are not limited; 120 requests a minute for every organisation until M6 plans; keys belong to a
      person and stop when that person is deactivated.
- [x] Developer docs and client (ED-76), decided 2026-12-09: the docs site and the npm package are published at launch
      (M6; register the domain and the npm organisation `axemtra`; the package is `@axemtra/api-client` since 2026-12-21); the deprecation promise holds from 0.5.5 (12 months; 6 months since 2026-12-10).
- [ ] Plans (ED-77), built as recommended: every v1 module on every plan, the plans differing in active assets
      (250 / 500 / 2,500 / Enterprise by agreement), Free 25 licences, site limits from Starter, SAML on Enterprise or the
      Pro add-on, API 60 / 120 / 600; every organisation starts on Free (no Beta exemption, decided 2026-12-09), so give
      each design partner its plan in the console before the update reaches the Cloud; a hard limit on Free and invoiced plans (the soft limit on Starter and Pro paid by card is built with Razorpay, ED-79); 14 days of grace,
      reminders 30 and 7 days before a contract ends. Run the [M6 checklist](acceptance/m6-checklist.md) 0.6.1.
- [ ] Self-service sign-up (ED-78), built as recommended: no CAPTCHA (honeypot, timing check, daily limits); the daily
      limits 20 per address, 5 mails per email, 3 organisations per email, 5 per address; `SIGNUP_ENABLED` off in
      production until you open it at the launch.
- [ ] Razorpay business account (decision 33, chosen 2026-12-10; several providers from 0.7.0): KYC, recurring payments (and international cards if wanted) turned on; test keys done (the live check passed 2026-12-10). Payments are built (ED-79, released in 0.6.3): run the [M6 checklist](acceptance/m6-checklist.md) "Razorpay test mode", then add Razorpay in the operator console with the live keys (from 0.7.0, our own GST invoices replace Razorpay's GST settings) ([razorpay.md](engineering/razorpay.md)).
- [ ] Razorpay payments (ED-79), built as recommended: no proration on Change plan, 7 days of grace after a failed payment, the soft limit (30 days, +20 %) on paid card plans, paid but unfinished sign-ups reused (check the Razorpay dashboard weekly), subscriptions of 10 years.
- [x] Provisional prices (plan decision 34, 2026-12-10): Starter ₹3,499 a month / ₹34,990 a year, Pro ₹10,999 a month / ₹1,09,990 a year, before GST; test-mode Razorpay plans created; to be validated with design partners (F-23). ED-79's other questions accepted as recommended.
- [ ] Cloud set-up (F-16), decided 2026-12-10 (plan decision 35): Coolify hosts the Cloud for M6, with PostgreSQL on the
      Coolify server (continuous backups and a tested restore; a managed database with a standby is reconsidered later);
      database backups (encrypted, write-only key, 35-day expiry) and the files in Cloudflare R2; GlitchTip for errors
      instead of Sentry. Still needed: the server in India, the R2 account and buckets, the domain. The web export's
      build sets `NEXT_PUBLIC_SITE_URL` (the public website, for the Help page's guide links; since 0.6.8).
      **2026-12-17 (ED-97):** the server's configuration, runbook and smoke check are ready
      ([deploy-coolify.md](engineering/runbooks/deploy-coolify.md)). **2026-12-18 (founder):** the database on the
      server itself (its own Coolify resource with pgBackRest to R2, B.128); recommended server 8 vCPU / 16 GB / 320 GB;
      a managed database later (runbook section 16).
- [ ] Store builds: a free Expo account for the builds (recommended), or builds without Expo (Android on any machine,
      iPhone on a Mac or GitHub's macOS runners, signing keys kept by us).
- [x] One Free organisation per person, any number of paid ones (decision 30, re-confirmed 2026-12-09); one shared
      `app.<domain>` for every organisation (decision 32, 2026-12-09); no Beta exemption, every organisation starts on
      Free (2026-12-09); docs site, npm package and the deprecation promise (ED-76, 2026-12-09; 6 months since 2026-12-10); a second Free organisation must be paid, no customer request for approval (decision 30, 2026-12-10), and no operator approval either (2026-12-11, in 0.6.7: the operator's Create organisation handles a special case).
- [ ] Product name and primary colour — before M3 store testing (F-30). **Name decided 2026-12-18: Axemtra, domain axemtra.com, store id `com.axemtra.app`** (ED-100, in 0.8.7; Trackora the same morning, superseded); still to do: trademark search, domain ownership and DNS. Colour: placeholder teal since v0.2.7.

**Hardware / data for M2 acceptance**

- [ ] Real label stock + printer and a USB barcode scanner for print/scan calibration (F-02, M2-TAG-04).
- [ ] An anonymised real asset spreadsheet and a Google Admin ChromeOS export for the import trial (F-09).

**GitHub**

- [ ] Verify `milan@altisinfonet.in` on the GitHub account so commits are credited.
- [ ] Replace `@OWNER` in `.github/CODEOWNERS`; set branch protection + required checks (see `docs/engineering/ci.md`).
- [x] GitHub Actions runs checked (2026-12-01): CI fixed in B.40 and B.42 (CodeQL and the Security workflow pass); the last
      hosted failures were one login timing test, made stable in B.43. The repository is **public**, so Actions minutes are
      free; making it private needs a plan for the Free plan's monthly minutes first.
- [x] 2026-12-24: CI fits the Free plan of a private repository (quick checks per push; long jobs and images on release
      tags or by hand; [ci.md](engineering/ci.md) section 10, AUDIT B.154). Not yet run on GitHub.
- [x] 2026-12-02: v0.3.5 pushed; CI on `main` fully green (every job, the optional mock web e2e, Security and CodeQL) after
      a test fix (the stocktake mock e2e matched a toast twice). The mobile redesign arrived as two commits authored by
      Claude; at the founder's request they were re-authored to user4 (same files) and `main` was force-pushed (backup
      bundle in `E:\Sayak\git-backups`), so Claude is not listed as a contributor.
- [ ] Review the open Dependabot pull requests (nine branches on 2026-12-01; the OpenTelemetry exporter was pinned on
      purpose). They were made before the 2026-12-01 history rewrite, so Dependabot recreates them on the new history.

**Long lead-time accounts (start early)**

- [ ] D-U-N-S number (F-05) → Apple Developer (F-06) and Google Play organisation account (F-07), needed for M3.
- [ ] Legal entity details, legal documents (F-04, F-11) before the M4 Cloud beta (first real users).
- [ ] Design-partner recruitment, 5–10 partners before the M4 Cloud beta (F-10).
- [ ] Data protection under the India DPDP Act with the lawyer: our role, privacy notice, breach steps, grievance contact (F-31), before the Cloud beta.
- [ ] Cloud account in an India region (AWS ap-south-1 or another provider with managed Postgres, F-16), email provider (F-19), final domain (F-03) and monitoring/paging accounts (F-22), all before the Cloud beta.

The full founder task list with timing is in [05_backlog.md](05_backlog.md) (F-01 … F-30).

## 5. Known gaps carried forward

- Label printing die-lines are unverified until the founder's print test (M2-TAG-04).
- Loan and import notifications are wired. The tenant day of the loan alerts is UTC (there is no tenant time zone setting yet, ED-21).
- Finished imports lose their rows, samples and file after 30 days (ED-25): download the error report first. The before-images for a v1.1 rollback go with them.
- API details the web works around (found while integrating the wizard): a draft import's `mapping` is `{}` although the contract lists `columns` as required; `import-wrong-state` / `import-stale-dry-run` / `import-quota-exceeded` carry `state`, `allowed`, `current_digest` as top-level members that the `Problem` schema does not list; a commit's `progress.total` counts every row but `processed` only the rows to write; `.csv` files that Windows reports as `application/vnd.ms-excel` are refused by the attachment type check (the web declares `text/csv`); a saved default of a mapping cannot be cleared; the values endpoint has no entries for location imports.
- Some API-only options have no UI yet: label copies/outlines/logo, force check-in when opening a repair,
  notification delivery log.
- Timeline: will be re-estimated now that M1 and most of M2 show the real pace (decision 22).
