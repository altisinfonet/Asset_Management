# Support process (M6-GTM-02)

> **DRAFT. The response targets are a PROPOSAL for the founder to decide**; they are not promised anywhere yet. The
> lawyer decides whether any of them goes into the Terms or an Enterprise agreement. Written 2026-12-16 for version
> 0.8.4.

Related: [incident-response.md](incident-response.md) (security incidents and breaches),
[data-inventory.md](data-inventory.md) section G (what a support message contains), guide
[25-get-help.md](../guides/25-get-help.md) and [24-let-support-look-in.md](../guides/24-let-support-look-in.md).

## 1. How customers reach us (what is built)

| Channel | Who | What happens |
| ------- | --- | ------------ |
| **Contact support** in the app (web user menu > Help and support; phone: Me > Help and support) | Any signed-in user | The message is stored in the organisation (`app.support_request`, reference `SR-...`) and emailed to the support address with the organisation, the person's name, email and roles, the plan, the app version, the user agent, the category (question, problem, billing, other) and the text. The person gets a confirmation email with the reference. At most 5 messages a person an hour |
| **Email** to the support address | Anyone (also people who cannot sign in, website visitors, people asking about their data) | Arrives in the mailbox directly |
| **Website contact page** | Anyone | Shows the email address (no form) |
| **Support access** | An organisation's Administrator | Grants our team time-limited access (1 h / 24 h / 7 days, read-only by default); see section 5 |

The support address is `support@axemtra.com` (the domain axemtra.com, decided 2026-12-18, ED-100;
`packages/schemas/src/support.ts`, server setting `SUPPORT_EMAIL`); the founder creates the mailbox (FOUNDER-TODO).

## 2. Where messages land (proposal)

1. **Beta (now to M6): a shared mailbox** for the support address, owned by the company, with two-step sign-in. Every
   in-app message has `SR-...` in the subject, so it can be found and quoted.
2. **Once several people answer: a help desk** that takes email in (Zoho Desk or Freshdesk were named). Add it to
   [subprocessors.md](subprocessors.md) before switching.
3. **One address for everything** (founder 2026-12-18): `support@axemtra.com` is the contact for customers and also
   for privacy requests, grievances and security reports (there is no `privacy@` or `security@`); the send-only
   `noreply@axemtra.com` is the sender of our mails. Whoever reads support@ must recognise a privacy request (access,
   correction, erasure, a grievance) or a vulnerability report and treat it first: privacy requests have legal
   deadlines (lawyer brief section 7, question 16). The website and legal pages name support@.

## 3. The flow for each message

1. **Read and tag** within the target (section 4): category (question, problem, billing, data request, security,
   other), plan of the organisation (in the in-app email), severity (section 3a).
2. **Security or possible data breach?** Stop and follow [incident-response.md](incident-response.md). Do not discuss
   details by email until the incident lead has assessed it.
3. **A request about personal data** (access, correction, erasure, a complaint):
   - From a person whose record an **organisation** keeps (a staff member, a student, a parent): we are the
     organisation's processor. Reply that we pass it to the organisation, and forward it to the organisation's
     Administrators the same day. Act on the organisation's written instruction (for example run `person:erase`,
     [database-roles.md](../engineering/database-roles.md) section 4). Do not decide the request ourselves.
   - About **our own data** (sign-up, billing, website, our emails): we answer as controller within the deadline the
     lawyer sets. Tools: the person's own account pages, the organisation's data export, `person:erase`.
   - "Delete my account": point to the in-app Delete my account, or the `/delete-account` page; an Administrator can
     also delete it.
   - Record every data request (date, who, what, decision, date closed) in a simple register.
4. **Needs a look inside the organisation?** Ask an Administrator to grant support access (Settings > Support access;
   read-only unless a fix needs changes). Never ask for passwords or authenticator codes.
5. **Answer** in plain words; quote the `SR-...` reference. Close when the customer confirms or after 7 days without a
   reply.
6. **Bug?** Create the backlog item with the reference, without copying personal data into the repository or the
   issue tracker (describe it, use the demo data to reproduce).

### 3a. Severity of a support request

| Severity | Meaning | Examples |
| -------- | ------- | -------- |
| **S1 Critical** | The service or a core action is down for an organisation, or a security / data concern | Nobody can sign in; check-out fails for everyone; "I can see another school's data" (then also an incident) |
| **S2 High** | An important feature broken with no workaround | Imports fail; labels do not print; a payment taken but the plan did not change |
| **S3 Normal** | A problem with a workaround, or a question | A report looks wrong; how to set up loaner pools |
| **S4 Low** | Suggestions, cosmetic issues | A wording, a feature idea |

## 4. Response targets per plan (PROPOSAL for the founder)

"First response" = a human reply that the request is understood (not the automatic confirmation). Business hours =
Monday to Friday, 09:30-18:30 India time, except Indian public holidays (**founder to confirm** the hours and whether
customers in other time zones get anything different).

| Plan | Channel | S1 Critical | S2 High | S3 Normal / S4 Low |
| ---- | ------- | ----------- | ------- | ------------------ |
| **Free** | Email, Contact support | Best effort, 1 business day | Best effort, 2 business days | Best effort, 5 business days |
| **Starter** | Email, Contact support | 8 business hours | 1 business day | 2 business days |
| **Pro** | Email, Contact support | 4 business hours | 8 business hours | 1 business day |
| **Enterprise** | As above plus a named contact | As agreed in the contract (suggestion: 2 hours, any day, for S1) | As agreed | As agreed |
| **Design partners (beta)** | Email, a direct line to the founder | Same day | 1 business day | 2 business days |

Notes for the decision:

- These are **targets**, not a service level with credits. Whether any target becomes a contractual promise is for the
  founder and the lawyer (the current Terms draft has "[Service level, if any]").
- A security report or a suspected data breach is always handled as an incident, whatever the plan.
- With one person answering, keep the published targets modest; the plan page currently shows a "Named contact and
  onboarding" line only for Enterprise.

## 5. Support access sessions (how our team looks inside)

Built in 0.6.6 (ED-82). Our rules on top of what the product enforces:

- Only start a session for an open support request, with its `SR-...` reference as the **reason** (the customer sees
  the reason in the email and the activity list).
- Use read-only unless the customer asked us to fix something and granted "allow changes".
- Look only at what the request needs; end the session when done (**End session**); never copy customer data out
  (screenshots only when needed for the ticket, deleted when the ticket closes).
- The product refuses support passwords, two-step, API keys, billing, users and roles, exports and the audit log
  screen, and records every page opened, in the customer's audit log and ours.
- Operator accounts: one per person, never shared; authenticator required; disabled the day someone leaves
  (`operator:disable`).

## 6. Communication templates

### 6.1 First reply

> Hello [name],
>
> Thank you for your message ([SR-reference]). [One sentence showing we understood the problem.] [Next step: what we
> will do, or what we need from you.] We will update you by [day/time].
>
> [Name], {product} support

### 6.2 Asking for support access

> To look at this with you, we need to see your organisation as you do. An Administrator can allow it under
> **Settings > Support access**: choose **1 hour** or **24 hours** and keep **Read-only** selected. You will get an email
> when we start, and you can see everything we opened and revoke access at any time. Please never send us your
> password or authenticator code.

### 6.3 A data request from a person whose organisation holds the record

> Hello [name],
>
> Thank you for your request about your personal data. [Organisation] decides how your data in {product} is used, and
> we handle it on their behalf. We have passed your request to [Organisation]'s administrators today; they will reply to
> you. If you do not hear from them, you can contact them directly [or: write to us again and we will follow up].

### 6.4 Planned maintenance (email to Administrators and the status page)

> On [date] from [time] to [time] ([time zone]) {product} will be [unavailable / slower] while we [reason in plain
> words]. Your data is not affected. The phone app keeps actions in its queue and sends them when the service is back.

### 6.5 Service disruption (status page and, for S1, email to affected Administrators)

> [Time, time zone] **Investigating**: [feature] is [not working / slow] for [some / all] customers. We are working on
> it and will update this page by [time].
>
> [Time] **Resolved**: [feature] works again since [time]. [One-sentence cause.] We are sorry for the disruption.

### 6.6 Security or data incident

Use [incident-response.md](incident-response.md) section 7; never the templates above.

## 7. What the founder needs to decide

1. The real support address(es) and the mailbox provider (and later the help desk).
2. The response targets of section 4 and the business hours.
3. Whether any target goes into the Terms or only into Enterprise agreements.
4. The Grievance Officer (name, address) for the privacy policy and data requests.
5. The register for data requests (a spreadsheet in the company's drive is enough to start).
