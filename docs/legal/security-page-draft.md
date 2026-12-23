# Security page (draft for the public website)

> **DRAFT FOR THE LAWYER AND THE FOUNDER. Not legal advice.** Customer-facing text for a future "Security" page,
> written in plain words, saying only what is built in version 0.8.4. Lines marked **[CHECK BEFORE PUBLISHING]**
> depend on the production set-up (M4-CLD-01), which does not exist yet; remove or reword them if they are not true
> on the day the page goes live. The website already has a shorter Security page (`apps/site`, texts `security.*` in
> `apps/site/src/i18n/messages/en.ts`); this draft is the fuller version for the lawyer to approve. Differences from the
> current page are listed at the end.

---

## Security at {product}

{product} keeps a register of your organisation's devices and the people who use them. That includes names and
email addresses of your staff, and for schools often students. This page explains how we protect that data today,
what we are still setting up, and how to reach us about security.

### Each organisation's data is kept apart

- Every organisation's data is separated **in the database itself** (PostgreSQL row-level security), not only in the
  application code. A request can only ever read the organisation its sign-in belongs to.
- Automated tests try to reach another organisation's data through every part of the API, directly and through the
  connection pooler, on every change. A change that breaks the separation cannot be released.
- Passwords, sign-in sessions and two-step verification secrets are kept behind a separate database role. The part of
  the service that serves your records cannot read them.
- Deleting data (erasing a person, deleting an organisation, removing old audit entries) runs under its own database
  role, and every such action is recorded.

### Signing in

- Passwords are stored only as Argon2id hashes. Passwords must have at least 12 characters; known breached passwords
  and simple repeated patterns are refused.
- Repeated wrong passwords lock the account for a while: first only for the address they come from, so a stranger's
  guesses do not lock you out elsewhere, and after many failures from all addresses for everyone.
- Two-step verification with an authenticator app and one-time recovery codes. An organisation can require it for its
  administrators or for everyone. We do not use SMS codes.
- On the web, a sign-in ends after 30 minutes without use and after 12 hours at most. On the phone app, a sign-in ends
  after 30 days without use and after 90 days at most. You can see your sign-ins and end the others at any time;
  administrators can end anyone's.
- You get an email when two-step verification is turned on for your account.

### Encryption

- Secrets we must store are encrypted with envelope encryption (AES-256-GCM) before they reach the database:
  two-step verification secrets, software licence keys, keys for connections to other systems, webhook signing
  secrets, payment provider keys, and the content of queued emails.
- Software licence keys are shown only to Administrators and Asset managers, and every reveal is recorded.
- Connections to the service use HTTPS; sign-in cookies are marked Secure and HttpOnly and the service refuses to run
  in production without them. **[CHECK BEFORE PUBLISHING: HTTPS everywhere and HSTS are set at the Cloud edge.]**
- Files and photos are stored in Cloudflare R2, which encrypts stored objects. **[CHECK BEFORE PUBLISHING: confirm in
  Cloudflare's documentation; state whether the database server's disk is encrypted.]**

### Files and photos

- Every upload is scanned for viruses before anyone can download it; an infected file is blocked.
- Location and camera details (EXIF, including GPS) are removed from photos by default; the phone app removes them
  before upload. An organisation can choose to keep the originals.
- Download links are signed and expire after two minutes.

### Audit log

- Every change is recorded: who made it, when, from which address, and the values before and after.
- Administrators can search and export the log and choose how long it is kept, up to their plan (Free 1 month,
  Starter 12 months, Pro 36 months).

### Our support team sees your data only with your permission

- Nobody on our team can open your organisation's records unless one of your Administrators grants support access,
  for 1 hour, 24 hours or 7 days.
- Access is read-only unless the Administrator allows changes. Even then, support can never see or change passwords,
  two-step verification, API keys, webhooks, Slack and Teams channels, notification rules, billing, users and roles,
  licence keys or the audit log screen, and cannot export your data.
- Each support session lasts at most one hour, needs our staff member's authenticator code and a reason, and is
  announced to your Administrators by email. Every page support opens is recorded; you can see the activity and revoke
  access at once.
- Our internal console shows us counts and account details of each organisation (name, owner, plan, payments), never
  your records.

### Your data stays yours

- An Administrator can download all of the organisation's data, including files, as one zip file at any time. The
  download is deleted from our storage after 7 days.
- Each person can delete their own account in the app or on the web. It is switched off at once and the personal data
  is erased 7 days later; the organisation's records then show "Erased person".
- An organisation that leaves can ask us to delete all of its data.

### Payments

- Card and UPI details are entered on the payment provider's own page and never pass through our servers. We keep
  only what we need for invoices and renewals, such as the card type and its last four digits.
- Customers outside India buy through Paddle, which acts as the seller and handles local tax.

### Hosting, backups and monitoring

- The service is hosted on a server in India. Files, photos and backups are stored with Cloudflare R2, which is not
  limited to India. **[CHECK BEFORE PUBLISHING: the server provider and region.]**
- **Being set up for the launch:** continuous database backups, encrypted before they leave our server, kept for 35
  days, with a restore that we rehearse every quarter; uptime and error monitoring with alerts. **[CHECK BEFORE
  PUBLISHING: replace "being set up" with what is live.]**

### Testing and reviews

- Before our first customers we completed a security review against the OWASP ASVS Level 2 checklist, with dependency,
  secret and container scans, and separate reviews of tenant isolation, sign-in and sessions, data input and output,
  and payments. Every finding was fixed or recorded.
- An outside tester's report (December 2026) was worked through; every finding was reproduced and fixed or answered.
- **An independent penetration test is planned before the public launch.** We will say here when it has been done.

### Certifications

We do not hold security certifications such as ISO 27001 or SOC 2 yet. If your organisation needs a security
questionnaire answered or our data processing agreement, write to {email}.

### Report a security problem

Found a security problem? Email {securityEmail}. Please give us a reasonable time to fix it before telling anyone
else, and do not access other customers' data or disrupt the service while testing. **[Lawyer: the disclosure policy
(F-11) and any safe-harbour wording.]**

---

## Notes for the reviewer (not for publication)

| Point | Fact and source |
| ----- | --------------- |
| Row-level security, isolation tests | `test/isolation/*` (route replay, direct and through PgBouncer), ED-61 roles; `docs/engineering/threat-model.md` |
| Separate roles | `app_identity` (sign-in), `app_retention` (deletion), `app_operator` (console); `docs/engineering/database-roles.md` |
| Password rules | Argon2id m=19456 KiB t=2 p=1, 12-128 characters, 10,000-entry breached list; `docs/engineering/auth-security.md` |
| Lockout | 5 failures per account and address, 50 per account from all addresses, 30 per address, over 15 minutes |
| Sessions | `SESSION_IDLE_MINUTES` 30, `SESSION_ABSOLUTE_HOURS` 12; phone `MOBILE_REFRESH_IDLE_DAYS` 30, `MOBILE_SESSION_ABSOLUTE_DAYS` 90 |
| Envelope encryption | `apps/api/src/crypto/secret-box.ts`, AES-256-GCM, master key as a file secret on the server (no KMS in the Coolify plan) |
| Virus scan, EXIF | ClamAV, `SCAN_REQUIRED` default true; `strip_exif_original` default true; phone `exif: false` and re-encode |
| Download links | `FILES_DOWNLOAD_URL_TTL_SECONDS` 120 |
| Support access | ED-82; durations `1h`, `24h`, `7d`; session at most 60 minutes (`SUPPORT_SESSION_MINUTES`) |
| Last-4 digits | `identity.payment_mandate.label`, e.g. "Visa ending 1234" |
| Backups | Plan decision 35 (amended 2026-12-10): pgBackRest or WAL-G to R2, encrypted, 35 days, quarterly restore drill, RPO 15 min, RTO 4 h. **Not built** |
| Pen test | F-21, planned M6; the interim external test (F-29) is the founder's decision |
| New sign-in email | **Not sent**: the template `auth.new-login` exists but no code calls it (finding F-7); do not claim it |

**Differences from the current website Security page** (`apps/site`): (1) it says sessions end after 30 minutes and
12 hours without mentioning the phone app's 30/90 days; (2) it says "every connection uses HTTPS" as a present fact
while the Cloud edge is not built; (3) it does not mention R2 outside India; (4) it says nothing about payments. None
of these was changed in the site; see [lawyer-brief.md](lawyer-brief.md) section 6.
