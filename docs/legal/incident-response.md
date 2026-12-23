# Incident response plan (personal data breaches and security incidents)

> **DRAFT FOR THE LAWYER. Not legal advice.** Our operational plan, written 2026-12-16 for version 0.8.4. Every legal
> duty and deadline below is marked **TO CONFIRM WITH THE LAWYER**; the lawyer decides the final wording, who must be
> told, and when. Story M4-CLD-03 (breach-response runbook, rehearsed once) and M6-SEC-04 (incident-response plan).

Related: [data-inventory.md](data-inventory.md), [subprocessors.md](subprocessors.md),
[support-process.md](support-process.md) (customer communication), runbooks in `docs/engineering/`.

## 1. Scope and definitions

- **Security incident**: anything that threatens the confidentiality, integrity or availability of the service or its
  data (an attack, a bug that exposes data, a lost key, a provider breach, a long outage).
- **Personal data breach**: a security incident that affects personal data: unauthorised access, disclosure, sharing,
  change, destruction, or **loss of access** (for example losing the master key would make stored two-step secrets
  unreadable; losing backups and the database would lose records). DPDP Act section 2(u) and GDPR Article 4(12) define
  it; the lawyer confirms the definition we use.
- **Our two roles** (working assumption, [data-inventory.md](data-inventory.md) section 1):
  - for **customer organisations' data** (people, custody, photos, audit log) we are the **processor**: our main duty is
    to tell the affected organisation quickly and help it meet its own duties;
  - for **our own data** (sign-up, billing, our staff, website, security logs) we are the **controller / Data
    Fiduciary**: we notify the regulator and the people ourselves.

## 2. Roles

The company is small: the founder is the only employee. Engineering is done by the founder with Claude (an AI
assistant working in the code repository); Claude has no access to production and acts only through the founder.

| Role | Who | Does |
| ---- | --- | ---- |
| **Incident lead** | The founder | Declares the incident and its severity, decides, approves every external message, keeps the log, is the contact for customers and regulators |
| **Engineering** | The founder with Claude | Investigates from code, logs and records the founder provides; prepares fixes, queries and commands; the founder runs them on production |
| **Legal adviser** | The lawyer (F-11) | Decides whether and whom to notify, reviews notices before they go out |
| **Grievance Officer / privacy contact** | To be named (F-31) | Receives questions from affected people |
| **Providers** | Server, R2, email, payment providers | Their own incident processes; we contact their support and record ticket numbers |

**Gap to close:** with one person there is no back-up when the founder is unreachable. Decide a deputy (a trusted
person with read-only access and the contact list) before the paid launch.

## 3. Detection

| Source | Status | What it shows |
| ------ | ------ | ------------- |
| Customer or person reports to the support address | Built (Contact support, SR-...) | Suspected exposure, wrong data, phishing |
| Security researcher | Website: "Found a security problem? Email ..." | Vulnerability reports |
| `identity.security_event` | Built | Failed sign-ins, lockouts, invalid credentials (aggregated), two-step events |
| Organisation audit log and operator audit | Built | Every change, every support session request, every operator action and deletion |
| Metrics (`/metrics`, Prometheus format) | Built, not shipped anywhere yet | Error rates, latencies, jobs |
| Uptime checks and status page (Better Stack) | Chosen, not set up | Outages |
| Error tracking (GlitchTip, self-hosted) | Chosen, not integrated | Application errors |
| Alerts to the founder's phone (5xx rate, sign-in failure spikes, job dead-letters) | Planned (threat model T-CL-6) | Attacks, failures |
| Provider notices (Cloudflare, server provider, email, payments) | External | Breaches at a provider |
| Dependency and secret scans in CI (Dependabot, gitleaks, Trivy) | Built | Vulnerable components, leaked secrets |

## 4. Severity levels

| Level | Meaning | Examples | Start within |
| ----- | ------- | -------- | ------------ |
| **SEV-1** | Personal data breach confirmed or very likely, or the whole service down | One organisation sees another's data; database, backup or master key leaked; a public R2 bucket; production credentials in a public place; ransomware on the server | At once, any hour |
| **SEV-2** | Breach suspected and being checked, or limited to one organisation or a few people; a major feature down | A support session or operator action that looks wrong; an email sent to the wrong person; a provider reports a breach that may include our data; sign-in down | Within 4 hours |
| **SEV-3** | A security weakness with no sign of use; partial outage | A vulnerability report; a dependency advisory that affects us; slow pages | Within 1 business day |
| **SEV-4** | Minor | Cosmetic security header issue | Next planned work |

Raise the level as soon as facts justify it; never lower it without writing down why.

## 5. The steps

Keep an **incident log** from the first minute: a private document with times (UTC and IST), facts, decisions, who was
told and when. It is the evidence for regulators and customers.

### 5.1 Triage (first hour for SEV-1/2)

1. Write down what was reported, by whom, when.
2. Decide the severity (section 4) and whether personal data may be involved.
3. **Preserve evidence before changing anything**: export the relevant audit log and operator audit entries, the
   security events, and copy the server's request logs for the period (log retention is **not configured yet**: copy
   them immediately, they may roll over). Note the deployed version (`GET /v1/version`).
4. Start the clock for notification duties (section 6): note when we became **aware**.

### 5.2 Contain

Choose what fits; each action is recorded by the product where noted.

| Situation | Action | How (runbook) |
| --------- | ------ | ------------- |
| One organisation compromised or attacking | **Suspend** it: no sign-in, sessions, phones or API keys work; nothing deleted | Operator console > Actions > Suspend... ([operator-console.md](../engineering/operator-console.md) section 5); recorded in the operator audit |
| A user's account taken over | Administrator disables the login (ends sessions); reset two-step; reset password; revoke the person's API keys (a password reset does not revoke them) | Settings > Users; guide 19 (API keys); [auth-security.md](../engineering/auth-security.md) section 4 |
| Support access misused | Customer revokes support access (ends sessions at once); we disable the operator account (`operator:disable`), which also ends its sessions | Settings > Support access; CLI `operator:disable --email ...` ([operator-console.md](../engineering/operator-console.md) section 9) |
| An operator's console sign-in compromised | `operator:disable`; then `operator:reset` for a new password and authenticator | CLI ([operator-console.md](../engineering/operator-console.md) section 2) |
| A bug exposes data across organisations | Take the affected route offline (deploy a fix or disable the feature); if unsure, put the service in maintenance (stop the API container in Coolify) | Coolify (runbook to write with M4-CLD-01) |
| Database password or role leaked | Rotate the role's password in PostgreSQL and the server's secret files; restart | [database-roles.md](../engineering/database-roles.md) |
| Master encryption key leaked | Generate a new key, keep the old as `MASTER_KEY_PREVIOUS`, re-wrap stored secrets, then remove the old key; also rotate secrets it protected (payment provider keys, webhook secrets, connection tokens) | [ADR 0004](../adr/0004-platform-services.md) (rotation) |
| Payment provider key leaked | Change keys in the operator console (asks for the authenticator code); rotate at the provider | [payments.md](../engineering/payments.md) section 1 |
| R2 or SMTP credentials leaked | Revoke and recreate at the provider; update the server's secrets; check the bucket's access logs | Provider dashboard |
| Server compromised | Isolate it (provider firewall), keep a disk snapshot for evidence, rebuild on a new server from images and the latest good backup | Restore drill runbook (M6-MON-03, not written yet) |
| Lost data (deletion, corruption) | Stop writes; restore from backup to a new server; restore one organisation from its data export if needed | Backups are **not built yet** (plan decision 35) |

### 5.3 Assess

Answer, in the incident log: which organisations, which categories of data ([data-inventory.md](data-inventory.md)),
how many people, whether children (students) or billing data are involved, whether the data was encrypted (secrets
are; records are not encrypted at field level), whether it was actually accessed (audit log, request logs), the start
and end time, the cause, and the likely consequences for the people.

### 5.4 Notify (section 6 for the duties; section 7 for templates)

The founder sends every notice after the lawyer has seen it, unless waiting would break a deadline.

### 5.5 Recover

Fix the cause with a test that fails before the fix, release it, verify, lift the suspension or maintenance, watch
closely for a week.

### 5.6 Review (within 10 business days of closing)

Write a blameless review: timeline, cause, what worked, what did not, actions with owners and dates. Record it in
`docs/AUDIT.md` (a B.* entry, without personal data) and update this plan, the threat model and the runbooks. Tell
affected customers the outcome if they were notified.

## 6. Notification duties and deadlines: ALL TO CONFIRM WITH THE LAWYER

| Situation | Who we tell | When (our understanding, **to confirm**) | Basis (to confirm) |
| --------- | ----------- | ---------------------------------------- | ------------------ |
| Breach of **customer organisations' data** (we are processor) | The affected organisation's Administrators (and the contact named in its DPA) | **Without undue delay**; our proposed internal target: within **24 hours** of becoming aware, with what we know, and updates as we learn more | GDPR / UK GDPR Art. 33(2); DPDP Act (the processor's contract with the Data Fiduciary); our DPA |
| The organisation's own duties (we help) | The organisation tells its regulator and its people | India: the Data Protection Board and each affected person **without delay**, and a detailed report to the Board **within 72 hours** (DPDP Rules 2025, rule 7, to confirm, including from when the rule applies). EU/UK: the supervisory authority within **72 hours** of awareness where required, the people without undue delay if high risk (GDPR Art. 33, 34) | DPDP Act s.8(6); DPDP Rules; GDPR |
| Breach of **our own data** (we are controller / Data Fiduciary): sign-up, billing, staff, logs | India: the Data Protection Board and each affected person; EU/UK: the competent authority and, if high risk, the people | As in the row above, now our own duty: India without delay plus the 72-hour report (to confirm); EU/UK 72 hours to the authority (to confirm which authority and whether we need an EU/UK representative) | DPDP Act s.8(6); GDPR Art. 33, 34 |
| A **cyber security incident** in India | CERT-In | Possibly **within 6 hours** of noticing certain incident types; CERT-In's 2022 directions also ask service providers to keep system logs for 180 days in India (**to confirm whether and how they apply to us**) | CERT-In directions of 28 April 2022 under IT Act s.70B |
| Payment data incident | The payment provider concerned | As their terms require (to confirm) | Provider terms |
| Customers with Enterprise agreements | Their named contact | As the agreement says | Contract |
| Everyone (service impact) | Status page | When customers are affected; no personal data on the status page | Our practice |

Information a regulator or a customer will want (have it ready from section 5.3): what happened and when, when we
became aware, categories and approximate numbers of people and records, likely consequences, measures taken and
proposed, what people can do to protect themselves, our contact person.

## 7. Templates

Fill the [brackets]; keep the language plain; never guess facts, say what is still being checked. The lawyer approves
the final versions.

### 7.1 Notice to an affected customer organisation (we are processor)

> Subject: Security incident affecting your {product} organisation [organisation name] - [reference INC-YYYY-NN]
>
> Dear [Administrator name],
>
> We are writing to tell you about a security incident that affects personal data in your {product} organisation.
>
> **What happened.** On [date and time, with time zone] [short factual description]. We became aware of it on [date
> and time].
>
> **What data is involved.** [Categories: for example names and email addresses of people in your organisation,
> custody records, photos]. About [number] people and [number] records are affected. [Whether students' data is
> involved.] [What is not affected: for example passwords, which are stored only as one-way hashes.]
>
> **What we have done.** [Containment and fixes, with times.]
>
> **What we are still checking.** [Open questions.] We will update you by [date and time] at the latest.
>
> **What this means for you.** As the organisation responsible for this data, you may have to inform the authorities
> and the people concerned. We will give you the information you need for that. [Suggested steps for your users, for
> example resetting passwords.]
>
> **Contact.** [Founder name], [email], [phone]. Please quote [reference].
>
> Altis Infonet Private Limited

### 7.2 Status page notice (no personal data, no organisation names)

> **[Investigating / Identified / Monitoring / Resolved]: [short title]**
>
> [Time, with time zone] We are investigating [reports of / a problem with] [feature]. [Impact in one sentence.] We
> will post an update by [time].
>
> Resolved: [time]. [Cause in one sentence, if it can be public.] Affected customers have been contacted directly.

### 7.3 Notice to affected people (when we are controller, or on a customer's request)

> Subject: Important: a security incident involving your information
>
> [Name], we are writing because information about you held by {product} [for: your organisation name] was involved
> in a security incident on [date]. The information concerned is [list]. [What happened in one or two sentences.]
> [What we have done.] We recommend that you [steps]. If you have questions, contact [Grievance Officer / privacy
> contact, email]. You may also complain to [the Data Protection Board of India / your data protection authority].

### 7.4 Internal incident log header

> Reference: INC-YYYY-NN · Severity: SEV-[n] · Declared: [time] by [name] · Aware since: [time] · Personal data:
> [yes / no / unknown] · Roles: processor for [organisations], controller for [our data] · Lawyer told: [time] ·
> Customers told: [list with times] · Regulators told: [list with times] · Closed: [time] · Review: [link]

## 8. Rehearsal and upkeep

- **Rehearse once before the first partner's data** (M4-CLD-03): a table-top exercise with the founder and the lawyer
  on a scenario (for example "an email with another school's student list was sent to the wrong Administrator"), timed
  against section 6. Record it in `docs/AUDIT.md`.
- Review this plan every six months, after each SEV-1 or SEV-2, and when a subprocessor, the hosting or the law
  changes.
- Before the paid launch: alerts to the founder's phone, log retention set (at least as long as the lawyer advises),
  backups with a tested restore, a deputy for the founder.
