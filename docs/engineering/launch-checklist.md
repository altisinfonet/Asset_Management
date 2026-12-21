# Launch checklist (go / no-go)

_Written 2026-12-17 (M6-LAUNCH-01). One page that decides whether the Cloud service opens to the public. Every line
must be ✅ or **accepted in writing by the founder** (the "Accepted risk" column, with the date) before public sign-up
is turned on. Update the status column as items close; the details live in the linked documents._

Legend: ✅ done · 🟡 in progress or partly done · ⬜ not started · 👤 needs the founder or the client.

## 1. Product

| # | Item | Status | Where |
| - | --- | --- | --- |
| P1 | Every v1 feature built and released | ✅ (0.8.x) | [FEATURES.md](../FEATURES.md) |
| P2 | Founder acceptance runs: M2 walk-through hardware steps, M5 checklist, payments in test mode with a refund | ⬜ 👤 | [acceptance/](../acceptance/) |
| P3 | The final run as a new customer, end to end, with a real payment and a refund (M6-LAUNCH-02) | ⬜ 👤 | backlog M6-LAUNCH-02 |
| P4 | Six languages: native-speaker reviews (Hindi, Spanish, French, German, Arabic); unreviewed ones stay "beta" | ⬜ 👤 | FOUNDER-TODO |
| P5 | Plans and features per plan decided | ⬜ 👤 | [PLAN-FEATURES-PROPOSAL.md](../PLAN-FEATURES-PROPOSAL.md) |
| P6 | Sign in with Google / Microsoft (M4-SHA-01): the Google and Microsoft apps registered (Google published and brand-verified, Microsoft with the `xms_edov` claim), the keys in Coolify (Locked), a check with real accounts; a calendar reminder before the Microsoft client secret expires (24 months at most) | 🟡 built and tested against a stand-in provider (ED-98, B.130); registration 👤 | [FOUNDER-TODO](../FOUNDER-TODO.md) section 4 |
| P7 | SAML single sign-on (M6-SSO-01..03), or moved to v1.1 in writing | ⬜ 👤 SSO provider | backlog |
| P8 | Product name **Axemtra** and domain **axemtra.com** (ED-100, decided 2026-12-18): domain bought or confirmed in the company's name, DNS at Cloudflare, trademark search by the lawyer; store id `com.axemtra.app` (decided, permanent after the first upload) | 🟡 decided and built in 0.8.7; ⬜ 👤 domain ownership, DNS, trademark | [decisions.md](decisions.md) ED-100, FOUNDER-TODO section 2 |

## 2. Security

| # | Item | Status | Where |
| - | --- | --- | --- |
| S1 | Internal security reviews (isolation, auth, files, payments) closed | ✅ (B.62, B.103, B.109-B.111) | [AUDIT.md](../AUDIT.md) |
| S2 | Enforcing browser security policy, hardened containers, nightly DAST | ✅ (B.119) | [security-review-2026-12.md](security-review-2026-12.md) |
| S3 | Real payment checkouts open under the security policy (no CSP errors in the console) | ⬜ 👤 | FOUNDER-TODO |
| S4 | Isolation suite run against the real servers through the production PgBouncer (M6-SEC-01) | ⬜ needs the server | backlog |
| S5 | External penetration test: booked, run on staging, every critical/high finding fixed and retested, **zero open cross-tenant finding** (M6-SEC-02) | ⬜ 👤 vendor | FOUNDER-TODO F-21 |
| S6 | Secrets only in the server's secret store; no development defaults (M4-CLD-01) | 🟡 the production file has no secret and no development default (`NODE_ENV=production`, secure cookies, no demo seed, `TRUST_PROXY=1`); secrets in Coolify's locked variables (B.126); needs the server | [runbooks/deploy-coolify.md](runbooks/deploy-coolify.md) |
| S7 | HTTPS everywhere with HSTS on the final domain (axemtra.com) | 🟡 HTTP redirected to HTTPS, HSTS on the app, the API, the website and the docs (tested locally, B.126); needs the domain's DNS | ADR 0002, [deploy-coolify.md](runbooks/deploy-coolify.md) |

## 3. Operations

| # | Item | Status | Where |
| - | --- | --- | --- |
| O1 | Servers set up (Coolify, India region) with the production configuration | 🟡 the configuration, runbook and smoke check are written and tested locally (ED-97, B.126); the database on the server as its own Coolify resource (founder 2026-12-18, B.128); the server (8 vCPU / 16 GB recommended) and accounts 👤 | [runbooks/deploy-coolify.md](runbooks/deploy-coolify.md) |
| O2 | Backups switched on to R2 (continuous WAL + nightly), encryption passphrase kept off the server | 🟡 built and drilled locally (B.117); in the Coolify database file with its scheduled tasks, backup and restore into a new volume tested locally (B.128); one R2 bucket shared with the files (B.135), so the server provider's automatic backups must be on too | [runbooks/backup-and-restore.md](runbooks/backup-and-restore.md) |
| O3 | **Timed restore drill on the real servers**, recorded against RPO 15 min / RTO 4 h (never cut) | ⬜ needs the server: `deploy/coolify/db-restore.sh` on production before the first pilot customer (deploy-coolify.md section 12) | same |
| O4 | Error tracking, uptime checks, status page and alerts live; on-call phone set | 🟡 built, off until the accounts exist (B.117) | [monitoring.md](monitoring.md) |
| O5 | Runbooks reviewed: service down, database, queue, backup, restore, data leak, payments, mail | ✅ written (B.117) | [runbooks/](runbooks/) |
| O6 | Capacity: the server size chosen from the load test; PgBouncer pool 24, API pool 20 | 🟡 measured locally (B.118) | [capacity.md](capacity.md) |
| O7 | Organisation lifecycle: suspend, cancel, purge after the window | 🟡 suspend built; cancel and purge being built | backlog M6-TOPS-02 |
| O8 | The monthly IP-to-country download on the server | ⬜ needs the server | FOUNDER-TODO |
| O9 | Real e-mail sending with the domain's SPF, DKIM and DMARC records (`noreply@axemtra.com`) | ⬜ 👤 domain DNS | CLIENT-REQUIREMENTS item 2 |

## 4. Legal and privacy

| # | Item | Status | Where |
| - | --- | --- | --- |
| L1 | Privacy policy, Terms of Service and data processing agreement by the lawyer, published on the website | ⬜ 👤 lawyer | [legal/lawyer-brief.md](../legal/lawyer-brief.md) |
| L2 | The website's draft legal pages corrected where they disagree with the product (D-1 to D-17) | ⬜ 👤 lawyer | same, section 6 |
| L3 | Terms and Privacy accepted at sign-up and linked in the app | 🟡 being built | lawyer brief F-items |
| L4 | Account deletion page and in-app deletion | ✅ (0.6.5) | guides |
| L5 | Retention periods set for every kind of record, confirmed by the lawyer | 🟡 being built; to confirm | [legal/data-inventory.md](../legal/data-inventory.md) |
| L6 | Grievance Officer named; the privacy contact is `support@axemtra.com` (one address, founder 2026-12-18; the lawyer confirms) | ⬜ 👤 | lawyer brief section 8 |
| L7 | Written refund policy (Paddle requires one) | ⬜ 👤 | lawyer brief |
| L8 | Business insurance (cyber and tech E&O) | ⬜ 👤 | CLIENT-REQUIREMENTS item 6 |
| L9 | Incident response plan rehearsed once | ⬜ | [legal/incident-response.md](../legal/incident-response.md) |

## 5. Payments

| # | Item | Status | Where |
| - | --- | --- | --- |
| B1 | Razorpay live: KYC done, recurring payments on, live keys in the operator console, live webhook set | ⬜ 👤 | [payments.md](payments.md) |
| B2 | Prices in INR and the other currencies entered and checked with the first customers | ⬜ 👤 | operator console, Prices |
| B3 | GST details on our invoices (GSTIN, state, SAC); the accountant's confirmations (LUT, location rule) | ⬜ 👤 | FOUNDER-TODO |
| B4 | A real payment and a real refund in live mode (small amount) | ⬜ 👤 | M6-LAUNCH-02 |
| B5 | Paddle for customers outside India: sandbox tested, then live approved (or launch India-only first, in writing) | ⬜ 👤 | FOUNDER-TODO |

## 6. Phone app

| # | Item | Status | Where |
| - | --- | --- | --- |
| A1 | Expo account (or a Mac) and our access to Apple and Google accounts | ⬜ 👤 | CLIENT-REQUIREMENTS item 9 |
| A2 | App icons, store texts, screenshots, privacy forms | ⬜ 👤 | [store-readiness.md](store-readiness.md) |
| A3 | Demo organisation for the reviewers (M6-MOBL-01) | 🟡 being built | backlog |
| A4 | App defaults to the Cloud address (M4-CLD-02) | ⬜ | backlog |
| A5 | TestFlight and Play internal testing, then approved by both stores | ⬜ | store-readiness.md |

## 7. Support and go-to-market

| # | Item | Status | Where |
| - | --- | --- | --- |
| G1 | Support mailbox (`support@axemtra.com`) or help desk, response times per plan, who answers | ⬜ 👤 | [legal/support-process.md](../legal/support-process.md) |
| G2 | Documentation site on `docs.axemtra.com`; website on `axemtra.com` with real company details | 🟡 built (both default to axemtra.com), waiting on the DNS and the company details | apps/docs, apps/site |
| G3 | Status page public (`status.axemtra.com`) | ⬜ 👤 Better Stack | monitoring.md |
| G4 | npm organisation `axemtra` for the developer library `@axemtra/api-client` | ⬜ 👤 | CLIENT-REQUIREMENTS item 8 |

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
