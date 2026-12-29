# Launch checklist (go / no-go)

_Written 2026-12-17 (M6-LAUNCH-01). One page that decides whether the Cloud service opens to the public. Every line
must be ✅ or **accepted in writing by the founder** (the "Accepted risk" column, with the date) before public sign-up
is turned on. Update the status column as items close; the details live in the linked documents._

**Last checked: 2026-12-29** (against v0.8.13, released 2026-12-29: final legal texts, CIN, ED-108..110; before it v0.8.12,
released 2026-12-23: Bengali, ED-106; v0.8.10 and v0.8.11, both released 2026-12-22). Sources: STATUS.md, FEATURES.md, VERSION.md, AUDIT.md, decisions.md, FOUNDER-TODO.md,
05_backlog.md and the code.

Legend: ✅ done · 🟡 in progress or partly done · ⬜ not started · 👤 needs the founder or the client.

## 1. Product

| # | Item | Status | Where |
| - | --- | --- | --- |
| P1 | Every v1 feature built and released | ✅ every v1 feature built and released up to 0.8.9; SAML single sign-on moved to v1.1 (row P7) | [FEATURES.md](../FEATURES.md) (SAML row ⏳) |
| P2 | Founder acceptance runs: M2 walk-through hardware steps, M5 checklist, payments in test mode with a refund | ⬜ 👤 | [acceptance/](../acceptance/) |
| P3 | The final run as a new customer, end to end, with a real payment and a refund (M6-LAUNCH-02) | ⬜ 👤 | backlog M6-LAUNCH-02 |
| P4 | Seven languages: native-speaker reviews (Hindi, Spanish, French, German, Arabic, Bengali); unreviewed ones stay "beta" | ⬜ 👤 | FOUNDER-TODO |
| P5 | Plans and features per plan decided | ⬜ 👤 | [PLAN-FEATURES-PROPOSAL.md](../PLAN-FEATURES-PROPOSAL.md) |
| P6 | Sign in with Google / Microsoft (M4-SHA-01): the Google and Microsoft apps registered (Google published and brand-verified, Microsoft with the `xms_edov` claim), the keys in Coolify (Locked), a check with real accounts; a calendar reminder before the Microsoft client secret expires (24 months at most) | 🟡 built in 0.8.7 and tested against a stand-in provider (ED-98, B.130); the keys can also be entered in the operator console > Settings > General since 0.8.8 (ED-101, B.137); the phone app has no Google/Microsoft buttons yet; registration 👤 | [FOUNDER-TODO](../FOUNDER-TODO.md) section 4 |
| P7 | SAML single sign-on (M6-SSO-01..03), or moved to v1.1 in writing | ✅ moved to **v1.1** (founder decision 2026-12-22); not built, not a launch blocker | [FEATURES.md](../FEATURES.md), backlog M6-SSO-01..03 |
| P8 | Product name **Axemtra** and domain **axemtra.com** (ED-100, decided 2026-12-18): domain bought or confirmed in the company's name, DNS at Cloudflare, trademark search by the lawyer; store id `com.axemtra.app` (decided, permanent after the first upload) | 🟡 decided and built in 0.8.7; ⬜ 👤 domain ownership, DNS, trademark | [decisions.md](decisions.md) ED-100, FOUNDER-TODO section 2 |

## 2. Security

| # | Item | Status | Where |
| - | --- | --- | --- |
| S1 | Internal security reviews (isolation, auth, files, payments) closed | ✅ (B.62, B.103, B.109-B.111) | [AUDIT.md](../AUDIT.md) |
| S2 | Enforcing browser security policy, hardened containers, nightly DAST | ✅ (B.119) | [security-review-2026-12.md](security-review-2026-12.md) |
| S3 | Real payment checkouts open under the security policy (no CSP errors in the console) | ⬜ 👤 | FOUNDER-TODO |
| S4 | Isolation suite run against the real servers through the production PgBouncer (M6-SEC-01) | ⬜ needs the server | backlog |
| S5 | External penetration test: booked, run on staging, every critical/high finding fixed and retested, **zero open cross-tenant finding** (M6-SEC-02) | ⬜ 👤 vendor | FOUNDER-TODO F-21 |
| S6 | Secrets only in the server's secret store; no development defaults (M4-CLD-01) | 🟡 the production file has no secret and no development default (`NODE_ENV=production`, secure cookies, no demo seed, `TRUST_PROXY=1`); secrets in Coolify's locked variables (B.126); mail, branding, sign-in keys and storage keys set in the operator console are stored encrypted (0.8.8, 0.8.9; B.137, B.140); the shared test server no longer uses the network all projects share (0.8.10, B.145); 👤 before the first real customer: the test's storage token replaced by two new ones (files, backups), the repository private, a server of our own | [runbooks/deploy-coolify.md](runbooks/deploy-coolify.md) |
| S7 | HTTPS everywhere with HSTS on the final domain (axemtra.com) | 🟡 HTTP redirected to HTTPS, HSTS on the app, the API, the website and the docs (tested locally, B.126); 👤 needs the domain's DNS (not set yet on 2026-12-22) | ADR 0002, [deploy-coolify.md](runbooks/deploy-coolify.md) |

## 3. Operations

| # | Item | Status | Where |
| - | --- | --- | --- |
| O1 | Servers set up (Coolify, India region) with the production configuration | 🟡 the configuration, runbook and smoke check are written and tested locally (ED-97, B.126); the database on the server as its own Coolify resource (founder 2026-12-18, B.128); a small variant for a shared server (0.8.10, ED-104, B.145). **Test server (2026-12-22):** a shared Coolify server, for testing only, never for real customers; the database resource runs there; the app is on hold until the client adds the DNS (`axemtra.com`, `app`, `docs`) and the e-mail service. The production server (8 vCPU / 16 GB recommended) 👤 | [runbooks/deploy-coolify.md](runbooks/deploy-coolify.md) sections 5, 17 |
| O2 | Backups switched on to R2 (continuous WAL + nightly), encryption passphrase kept off the server | 🟡 built and drilled locally (B.117); in the Coolify database file with its scheduled tasks, backup and restore into a new volume tested locally (B.128); one R2 bucket shared with the files (B.135), created 2026-12-21 (FOUNDER-TODO); **on the shared test server** the database backs up to R2: first full backup OK 2026-12-21, the nightly, midday and metrics tasks set; ⬜ on the production server, with the server provider's automatic backups on too | [runbooks/backup-and-restore.md](runbooks/backup-and-restore.md) |
| O3 | **Timed restore drill on the real servers**, recorded against RPO 15 min / RTO 4 h (never cut) | ⬜ needs the production server: `deploy/coolify/db-restore.sh` there before the first pilot customer (deploy-coolify.md section 12); can be rehearsed on the test server | same |
| O4 | Error tracking, uptime checks, status page and alerts live; on-call phone set | 🟡 built, off until the accounts exist (B.117) | [monitoring.md](monitoring.md) |
| O5 | Runbooks reviewed: service down, database, queue, backup, restore, data leak, payments, mail | ✅ written (B.117) | [runbooks/](runbooks/) |
| O6 | Capacity: the server size chosen from the load test; PgBouncer pool 24, API pool 20 | 🟡 measured locally (B.118) | [capacity.md](capacity.md) |
| O7 | Organisation lifecycle: suspend, cancel, purge after the window | ✅ suspend, cancel, undo, legal hold and the purge after the window (0.8.5, ED-94, B.122); 👤 the lawyer confirms the 30-day window | [runbooks/organisation-lifecycle.md](runbooks/organisation-lifecycle.md) |
| O8 | The monthly IP-to-country download on the server | ⬜ needs the production server | FOUNDER-TODO (IP-to-country) |
| O9 | Real e-mail sending with the domain's SPF, DKIM and DMARC records (`noreply@axemtra.com`) | ⬜ 👤 domain DNS and the e-mail service (the account can be entered in the operator console > Settings > Email since 0.8.8) | CLIENT-REQUIREMENTS item 2 |
| O10 | Operator console Settings checked with real accounts: Email (real provider, Gmail and Outlook), Branding (logo and tab icon on every site, an iPhone home screen), General (support address, invoice company details), Storage (a real R2 key; S3 only if wanted) | 🟡 built in 0.8.8 (ED-101, B.137) and 0.8.9 (ED-102, ED-103, B.140-B.144), tested with stand-ins only; 👤 the checks with real accounts | [operator-console.md](operator-console.md) sections 7c, 7d; FOUNDER-TODO section 4 |

## 4. Legal and privacy

| # | Item | Status | Where |
| - | --- | --- | --- |
| L1 | Privacy policy, Terms of Service and data processing agreement by the lawyer, published on the website | ⬜ 👤 lawyer | [legal/lawyer-brief.md](../legal/lawyer-brief.md) |
| L2 | The website's draft legal pages corrected where they disagree with the product (D-1 to D-17) | ⬜ 👤 lawyer | same, section 6 |
| L3 | Terms and Privacy accepted at sign-up and linked in the app | ✅ at sign-up and linked in the app (0.8.5, B.121), at an invitation (0.8.6, B.125), carried to a new organisation (0.8.6, B.129), an old sign-up asked again (0.8.7, B.131); 👤 the lawyer decides whether existing logins accept again | lawyer brief F-6, section 7 |
| L4 | Account deletion page and in-app deletion | ✅ (0.6.5) | guides |
| L5 | Retention periods set for every kind of record, confirmed by the lawyer | 🟡 built as proposals (0.8.5, ED-93, B.121); 👤 the lawyer confirms | [legal/data-inventory.md](../legal/data-inventory.md) |
| L6 | Grievance Officer named; the privacy contact is `support@axemtra.com` (one address, founder 2026-12-18; the lawyer confirms) | ⬜ 👤 | lawyer brief section 8 |
| L7 | Written refund policy (Paddle requires one) | ⬜ 👤 | lawyer brief |
| L8 | Business insurance (cyber and tech E&O) | ⬜ 👤 | CLIENT-REQUIREMENTS item 6 |
| L9 | Incident response plan rehearsed once | ⬜ the plan is a draft for the lawyer (0.8.5, B.120); not rehearsed | [legal/incident-response.md](../legal/incident-response.md) |

## 5. Payments

| # | Item | Status | Where |
| - | --- | --- | --- |
| B1 | Razorpay live: KYC done, recurring payments on, live keys in the operator console, live webhook set | ⬜ 👤 (test keys done; renewals run on the scheduler since 0.8.8, B.139, not yet with a real provider) | [payments.md](payments.md) |
| B2 | Prices in INR and the other currencies entered and checked with the first customers | ⬜ 👤 | operator console, Prices |
| B3 | GST details on our invoices (GSTIN, state, SAC); the accountant's confirmations (LUT, location rule) | ⬜ 👤 | FOUNDER-TODO |
| B4 | A real payment and a real refund in live mode (small amount) | ⬜ 👤 | M6-LAUNCH-02 |
| B5 | Customers outside India: Paddle (0.8.4, ED-89) and Stripe (0.8.7, ED-99) are built without accounts; at least one sandbox / test mode tested, then live approved (or launch India-only first, in writing) | ⬜ 👤 accounts | FOUNDER-TODO, [payments.md](payments.md) sections 11, 12 |

## 6. Phone app

| # | Item | Status | Where |
| - | --- | --- | --- |
| A1 | Expo account (or a Mac) and our access to Apple and Google accounts | 🟡 the Apple and Google Play organisation accounts exist (founder 2026-12-16); ⬜ 👤 the Expo account and our access | CLIENT-REQUIREMENTS item 9 |
| A2 | App icons, store texts, screenshots, privacy forms | ⬜ 👤 | [store-readiness.md](store-readiness.md) |
| A3 | Demo organisation for the reviewers (M6-MOBL-01) | ✅ built (0.8.5, ED-95, B.123: `cli demo:review-tenant`); ⬜ created on the Cloud server and its login entered in the store consoles | [store-readiness.md](store-readiness.md) |
| A4 | App defaults to the Cloud address (M4-CLD-02) | ✅ since 0.6.1 (plan decision 32: no server to choose); `https://app.axemtra.com` since 0.8.7 (ED-100) | `apps/mobile/src/lib/config.ts` (`CLOUD_API_URL`) |
| A5 | TestFlight and Play internal testing, then approved by both stores | ⬜ | store-readiness.md |

## 7. Support and go-to-market

| # | Item | Status | Where |
| - | --- | --- | --- |
| G1 | Support mailbox (`support@axemtra.com`) or help desk, response times per plan, who answers | ⬜ 👤 | [legal/support-process.md](../legal/support-process.md) |
| G2 | Documentation site on `docs.axemtra.com`; website on `axemtra.com` with real company details | 🟡 built (both default to axemtra.com; the operator's logo and tab icon since 0.8.9, ED-103), waiting on the DNS and the company details | apps/docs, apps/site |
| G3 | Status page public (`status.axemtra.com`) | ⬜ 👤 Better Stack | monitoring.md |
| G4 | npm organisation `axemtra` for the developer library `@axemtra/api-client` | ⬜ 👤 (the package renamed in 0.8.8, B.138; not published) | CLIENT-REQUIREMENTS item 8 |

## 8. Launch day

Only when sections 1-7 are ✅ or accepted in writing.

1. Freeze: no merges to `main` except fixes for the launch.
2. Take a full backup and confirm it reached R2; note the time.
3. Deploy the release tag to production; run `migrate` (expand-only migrations); watch `/status` and the alerts for
   30 minutes.
4. The founder signs up as a stranger, pays, invites a colleague, scans a label on the phone, and refunds the payment.
5. Turn on public sign-up in the operator console.
6. Watch errors, latency, sign-ups and payments for the first 24 hours; the on-call phone is on.

**Rollback:** turn public sign-up off again (existing customers keep working); if the release itself is faulty,
redeploy the previous image (migrations are expand-only, so the previous release still runs on the new schema); if
data is damaged, follow [runbooks/backup-and-restore.md](runbooks/backup-and-restore.md).

## 9. Sign-off

| Who | Decision | Date |
| --- | --- | --- |
| Founder | Go / No-go | |
| Accepted risks (each line number and reason) | | |
