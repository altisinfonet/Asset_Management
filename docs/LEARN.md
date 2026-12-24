# Learn: the ideas and technologies behind Axemtra

This guide explains, in plain words, the new ideas and tools we bring into the product. Each lesson says **what it is**,
**why we need it**, **how it works in our product**, gives **a simple example**, and says **where to look** in the
repository. A new lesson is added every time we build something that uses a new idea.

Lessons so far:

1. [Backups with pgBackRest, and RPO and RTO](#1-backups-with-pgbackrest-and-rpo-and-rto)
2. [Monitoring and alerts](#2-monitoring-and-alerts)
3. [Load testing with k6, and the capacity model](#3-load-testing-with-k6-and-the-capacity-model)
4. [Content Security Policy (CSP) with page hashes](#4-content-security-policy-csp-with-page-hashes)
5. [Read-only, locked-down containers](#5-read-only-locked-down-containers)
6. [OWASP ZAP: attacking our own app every night](#6-owasp-zap-attacking-our-own-app-every-night)
7. [Paddle as a Merchant of Record](#7-paddle-as-a-merchant-of-record)
8. [Data retention: keep personal data only as long as needed](#8-data-retention-keep-personal-data-only-as-long-as-needed)
9. [Consent records and the right to erasure](#9-consent-records-and-the-right-to-erasure)
10. [Recognising a new device for the "New sign-in" email](#10-recognising-a-new-device-for-the-new-sign-in-email)
11. [Cancelling an organisation: grace period, legal hold and tombstone](#11-cancelling-an-organisation-grace-period-legal-hold-and-tombstone)
12. [Feature switches: built, but off until the Terms allow it](#12-feature-switches-built-but-off-until-the-terms-allow-it)
13. [Push notifications on the phone](#13-push-notifications-on-the-phone)
14. [The App Review demo organisation](#14-the-app-review-demo-organisation)
15. [Usage views: counting cheaply, then rolling up](#15-usage-views-counting-cheaply-then-rolling-up)
16. [Stripe next to Paddle: seller or Merchant of Record, and webhook signatures](#16-stripe-next-to-paddle-seller-or-merchant-of-record-and-webhook-signatures)
17. [Sign in with Google or Microsoft: OAuth, OpenID Connect, PKCE and ID tokens](#17-sign-in-with-google-or-microsoft-oauth-openid-connect-pkce-and-id-tokens)
18. [Settings you can change while it runs: encrypting them, and testing before switching on](#18-settings-you-can-change-while-it-runs-encrypting-them-and-testing-before-switching-on)
19. [One program, three processes: why a job can pass its tests and fail on the server](#19-one-program-three-processes-why-a-job-can-pass-its-tests-and-fail-on-the-server)
20. [Where files live: buckets, signed links and CORS, and moving them safely](#20-where-files-live-buckets-signed-links-and-cors-and-moving-them-safely)
21. [A static site that still shows something that changes](#21-a-static-site-that-still-shows-something-that-changes)
22. [Sharing a small server: memory limits, and an image registry](#22-sharing-a-small-server-memory-limits-and-an-image-registry)
23. [Security fixes without surprises: a dated package snapshot, retries, and checking what arrived](#23-security-fixes-without-surprises-a-dated-package-snapshot-retries-and-checking-what-arrived)
24. [Sign in with Google in a phone app: the system browser window and a hand-off](#24-sign-in-with-google-in-a-phone-app-the-system-browser-window-and-a-hand-off)
25. [Numbering systems: why Bengali needs -u-nu-latn](#25-numbering-systems-why-bengali-needs--u-nu-latn)
26. [Incoming webhooks: a URL that is a password](#26-incoming-webhooks-a-url-that-is-a-password)
27. [One-time links, and why opening a link must never press a button](#27-one-time-links-and-why-opening-a-link-must-never-press-a-button)

---

## 1. Backups with pgBackRest, and RPO and RTO

**What it is.** pgBackRest is a backup tool made for PostgreSQL, our database. It makes two kinds of copies:

- a **full backup** every night: a complete copy of the database;
- a **continuous WAL archive**: PostgreSQL writes every change into a running diary called the *write-ahead log* (WAL).
  pgBackRest ships each page of that diary to storage as soon as it is finished, at least once a minute.

**Why we need it.** A full copy once a night alone would lose up to a day of customers' work. With the diary we can
replay the changes on top of last night's copy and stop at any moment we choose. This is called **point-in-time
recovery** (PITR): "give me the database as it was at 14:32, just before someone deleted 5,000 assets by mistake".

**Two numbers every backup plan promises:**

| Term | Meaning | Our target | Measured in the drill |
|---|---|---|---|
| **RPO**, recovery point objective | How much finished work we may lose | 15 minutes | 48.5 seconds |
| **RTO**, recovery time objective | How long until the service works again | 4 hours | 34 seconds (small local database) |

**How it works in our product.**

- The backups go to Cloudflare R2, which is cheap cloud file storage. They go to the folder `db-backups/` of our one
  bucket, next to the customers' files (`tenants/`). Two buckets would be safer (**least privilege**: a key should open
  only what it needs, and an R2 key opens a whole bucket), so the server's own automatic backups are the copy that a
  stolen R2 key cannot delete.
- Everything is **encrypted before upload** with a passphrase only we keep. Anyone who steals the bucket gets
  unreadable data.
- We keep 35 days of history.
- A **restore drill** script restores the backup into a fresh database, checks the data and times every step. A backup
  you have never restored is only a hope.

**Example.** At 10:00 a customer reports that their whole site list vanished at about 09:40. We restore a side copy of
the database to 09:39, export that one organisation's sites and give them back. Nobody else is affected.

**Where to look.** [docker/backup/](../docker/backup/), [scripts/backup/restore-drill.sh](../scripts/backup/restore-drill.sh),
the runbook [engineering/runbooks/backup-and-restore.md](engineering/runbooks/backup-and-restore.md).

---

## 2. Monitoring and alerts

**What it is.** Monitoring means that the product reports its own health all the time, so we learn about a problem
before customers do. It has three parts:

- **Error tracking**: when the app crashes somewhere, the error and where it happened are sent to a dashboard. We use
  GlitchTip, a free tool that is compatible with Sentry.
- **Metrics**: numbers measured every few seconds, such as requests a second, slow answers, jobs waiting and database
  connections in use. These go to Grafana Cloud's free plan.
- **Uptime checks**: an outside service (Better Stack) calls our `/readyz` address every minute from the internet.
  It shows a public status page.

**Alerts** are rules on those numbers. For example: "if more than 5% of requests fail for 5 minutes, wake someone up".
We wrote 26 rules. Each one points to a **runbook**, a short "what to do when this happens" page, and we wrote 8 of
them.

**Why we need it.** We are one person running a service that companies depend on. Without monitoring, the first sign
of trouble is an angry email.

**How it works in our product.**

- Every part (the api, the worker and the scheduler) has a private port, 9464, with `/metrics` (the numbers) and
  `/status` (each dependency checked).
- Error reports go through a **scrubber** that removes passwords, tokens and email addresses before anything leaves
  the server.
- Each piece stays **off** until its address or key is set, so nothing is sent anywhere by accident.

**Example.** The mail provider stops accepting our emails. The alert "mail not sent" fires, the runbook
[mail-not-sent.md](engineering/runbooks/mail-not-sent.md) tells us what to check, and the emails wait in the queue and
are retried. They are not lost.

**Where to look.** [engineering/monitoring.md](engineering/monitoring.md), [engineering/runbooks/](engineering/runbooks/README.md).

---

## 3. Load testing with k6, and the capacity model

**What it is.** A load test pretends to be many users at once and measures how the server copes. We use **k6**, a
free tool where you write in JavaScript what a "virtual user" does (sign in, open the asset list, search, check an
asset out) and then run hundreds of them together.

**Words you will see:**

- **rps**, requests a second: how busy the server is.
- **p95**, the 95th percentile: 95 out of 100 requests were faster than this. It is better than the average, because
  the average hides the slow requests that annoy people.
- **Capacity model**: from the measurements, how many organisations and assets one server can carry, and when we need
  a bigger one.

**Why we need it.** It tells us which server to rent and what it costs per customer, *before* customers find the limit
for us.

**What we learned.**

- One server with 4 CPUs and 8 GB of memory serves **about 50 requests a second** with a p95 of 177 ms. That is
  enough for about 250 organisations or 1 million assets.
- It did **not** reach 100 a second. The CPU runs out first.
- So: a 4 CPU / 8 GB server for the pilot, and an 8 CPU / 16 GB server for the launch.
- The server costs about $0.20-0.25 a month per organisation.
- When the database is too busy, the api now answers **503 with `Retry-After`** ("try again in 5 seconds") instead of
  a confusing error.

**Where to look.** [loadtest/](../loadtest/README.md), [engineering/capacity.md](engineering/capacity.md).

---

## 4. Content Security Policy (CSP) with page hashes

**What it is.** CSP is a list of rules the server sends with every page. It tells the browser exactly which scripts it
may run and which addresses the page may talk to. Anything not on the list is blocked.

**Why we need it.** The most common web attack is **cross-site scripting (XSS)**: an attacker gets their own JavaScript
into our page, for example through an asset name like `<script>steal()</script>`, and it runs in a customer's browser
with their session. React already escapes such text, and CSP is the **second lock**. Even if something slips through,
the browser refuses to run a script that is not on the list.

**Page hashes.** Our pages have a few small scripts written directly inside them. Instead of allowing "any inline
script", which would defeat the point, our build computes a **SHA-256 hash**, a fingerprint, of each of these scripts
and puts the fingerprints in the policy. The browser runs an inline script only if its fingerprint matches. If an
attacker changes even one character, the fingerprint no longer matches and the script is blocked.

**Example of a rule.**

```
script-src 'self' 'sha256-Abc123…' https://checkout.razorpay.com https://cdn.paddle.com
frame-ancestors 'none'
```

This means: run scripts only from our own site, the exact inline script with that fingerprint, and the payment
providers' checkout code. `frame-ancestors 'none'` means no other website may show our app inside a frame. That stops
"clickjacking", where an attacker hides our page under their own buttons.

**Where to look.** [apps/web/scripts/lib/security-headers.mjs](../apps/web/scripts/lib/security-headers.mjs)
(the same idea is used for the website and the help site).

---

## 5. Read-only, locked-down containers

**What it is.** Our services run in **Docker containers**: sealed boxes that hold one program and everything it needs.
We lock these boxes down in three ways:

- `read_only: true`: the program cannot change its own files. The only writable place is `/tmp`, which is a small RAM
  disk.
- `cap_drop: [ALL]`: Linux gives programs special powers called "capabilities", such as changing file owners or
  binding to low ports. We remove all of them.
- `no-new-privileges`: the program can never become a more powerful user, even through a bug.

**Why we need it.** If an attacker ever found a hole in our code, they would land in a box where they cannot install
tools, cannot change our program to hide inside it, and cannot climb to more power. The damage stays small. This idea
is called **defence in depth**: several locks, so that one failure is not a disaster.

**Example.** An attacker tries to download a hacking tool into the api container. The write fails because the file
system is read-only.

**Where to look.** [docker-compose.yml](../docker-compose.yml) (the `x-locked-down` settings), [engineering/threat-model.md](engineering/threat-model.md).

---

## 6. OWASP ZAP: attacking our own app every night

**What it is.** OWASP is a non-profit organisation for web security. **ZAP** is its free tool that behaves like an
attacker. It visits the pages, sends strange and dangerous inputs to every API endpoint, and reports anything that
looks weak. This is called **DAST**, *dynamic* application security testing, because it tests the *running* app. It
does not read the code. (CodeQL, which we also run, reads the code instead. That is *static* testing.)

**Why we need it.** It finds the kind of problems a human tester forgets to try, every night, for free.

**How it works in our product.** A GitHub workflow starts the whole product in a temporary machine every night at
02:15 UTC. It runs ZAP's *baseline* scan of the web app and its *API* scan using our OpenAPI contract. If ZAP finds
something we have not reviewed and accepted, the run turns red.

**Example: what it found.** The first full run found two endpoints that crashed with a `500` error instead of politely
saying "bad input":

- **Billing details:** saving billing details with an invisible NUL character (character zero) crashed, because
  PostgreSQL refuses that character. Now *every* endpoint refuses it up front, with `422` (body) or `400` (address).
- **Snipe-IT test:** testing a Snipe-IT connection with a token that contained a line break crashed. The token is now
  trimmed and checked.

**Where to look.** [.github/workflows/dast.yml](../.github/workflows/dast.yml), [docker/zap/](../docker/zap/),
[engineering/security-review-2026-12.md](engineering/security-review-2026-12.md).

---

## 7. Paddle as a Merchant of Record

**What it is.** Normally *we* are the seller. The customer pays us through a payment gateway such as Razorpay, and we
must charge the right tax and file it. A **Merchant of Record (MoR)** is a company that becomes the official seller in
our place. Paddle buys the subscription from us and resells it to the customer. Paddle then:

- charges the correct VAT or sales tax for every country and pays it to that country;
- issues the invoices;
- handles card retries, refunds and chargebacks;
- pays us the rest, after its fee (about 5% plus a small amount per payment).

**Why we need it.** Selling to the EU, the UK, the US and other countries means registering for tax in many of them.
That is impossible for a small team. With an MoR, we only deal with Paddle.

**How it works in our product.**

- Customers in India pay through Razorpay (or another Indian gateway), and we issue the GST invoice ourselves.
- Customers outside India can pay through Paddle. Paddle's checkout opens on our Plan page.
- Paddle tells our server about payments and renewals with **webhooks**. A webhook is a message Paddle sends to our
  address, signed with a secret, so that we can prove it really came from Paddle.
- The organisation's admin picks the provider. Paddle's invoices, which carry the local tax, appear in the same
  invoice list as ours.

**Example.** A company in Germany picks Pro in euros. Paddle charges 19% German VAT on top, sends them a VAT invoice
and takes care of the tax. Our product records the subscription when Paddle's webhook arrives.

**Where to look.** [engineering/payments.md](engineering/payments.md) section 11, [apps/api/src/billing/paddle/](../apps/api/src/billing/paddle/).

---

## 8. Data retention: keep personal data only as long as needed

**What it is.** A *retention period* is how long we keep a kind of record before we delete it. Privacy laws (India's
DPDP Act, the EU's GDPR) say personal data must not be kept "forever, just in case".

**How it works in our product.** A daily job deletes old records in **batches** of a few hundred rows, so the database
never locks a large table for long:

| Record | Kept for |
|---|---|
| Ended sign-in sessions | 90 days |
| Security events | 12 months |
| Our staff's activity log | 24 months (the records that prove a deletion happened are kept) |
| Notifications | 12 months |
| Support messages | 24 months after the last change |
| Unfinished sign-ups | 30 days |

Each period is a server setting, so the lawyer can change it without new code. The job uses a **separate database
account**, `app_retention`, which is the only one allowed to delete these records. The normal app account cannot, so a
bug in everyday code cannot wipe history. This idea is called **least privilege**: give each part only the powers it
needs.

**Where to look.** [apps/api/src/retention/record-retention.ts](../apps/api/src/retention/record-retention.ts),
[engineering/database-roles.md](engineering/database-roles.md).

---

## 9. Consent records and the right to erasure

**Consent records.** Ticking "I agree to the Terms" only counts if we can *prove* it later. So we store **when** it was
ticked and **which version** of the texts it was (`LEGAL_TERMS_VERSION`, for example `2026-12`). If a customer
disputes it, we can show "you accepted version 2026-12 on 17 December".

**The right to erasure.** People can ask for their personal data to be deleted, and we must delete *every* copy. The
hard part is *finding* the copies: the person record, the sign-up email, the copy in our operator console, old
sign-ups and security events. A test searches every text column in the whole database for the email address after an
erasure and fails if it finds one.

The person record itself stays, renamed "Erased person". The organisation's history (who had which laptop) still makes
sense, but nobody can tell who it was. This is called **anonymisation**.

**202 Accepted.** The Erase button answers "202: accepted, it will be done shortly" instead of making you wait. The
scheduler does the work in the background. The page stays fast, and the job can retry if something fails. This
pattern is called **asynchronous processing**.

**Where to look.** [apps/api/src/retention/person-erasure.ts](../apps/api/src/retention/person-erasure.ts),
the guide [guides/07-people-and-logins.md](guides/07-people-and-logins.md).

---

## 10. Recognising a new device for the "New sign-in" email

**What it is.** When someone signs in from a device we have not seen for them in 90 days, we email them. If it was not
them, they can act quickly. Banks and Google do the same.

**How it works.**

- The browser gets a random value in a cookie called `__Host-at_device`. The phone sends its own device id.
- We store only the **hash** of that value, a one-way fingerprint. Even someone reading our database cannot get the
  cookie back.
- At sign-in we compare fingerprints. If there is no match, the email goes out, at most 3 an hour.
- The `__Host-` prefix makes the browser lock the cookie to our exact site and send it only over HTTPS. No other
  sub-domain can read or overwrite it.
- We do *not* use the IP address to recognise a device. It changes all the time (mobile networks, Wi-Fi), and it is
  itself personal data.

**Where to look.** [apps/api/src/auth/new-device.service.ts](../apps/api/src/auth/new-device.service.ts).

---

## 11. Cancelling an organisation: grace period, legal hold and tombstone

**Grace period.** When an organisation is cancelled, its data is **not** deleted at once. The organisation is blocked
(nobody can sign in), but its data stays for 30 days. This is called a *soft delete*: a mistake can still be undone
("Undo cancel"), and the customer can ask support for a full export. Seven days before the end, the Administrators get
a last-notice email. Only then does the daily job delete everything. This is the *hard delete*, or *purge*.

**Legal hold.** If there is a court case or an investigation, the law can require us to keep the data. An operator
sets a **legal hold**, and nothing of that organisation is deleted until the hold is lifted, whatever the dates say.

**Tombstone.** After the purge we keep a tiny record that the organisation existed and was deleted on a certain day:
counts, dates and *hashes* of its name, but no personal data. It is our proof that we deleted it, if anyone asks.

**Where to look.** The runbook [engineering/runbooks/organisation-lifecycle.md](engineering/runbooks/organisation-lifecycle.md),
decision ED-94 in [engineering/decisions.md](engineering/decisions.md).

---

## 12. Feature switches: built, but off until the Terms allow it

**What it is.** The storage clean-up removes the oldest files of an organisation that stays over its plan's storage
for 12 months. Removing a customer's files is serious, so the customer must have agreed to this rule in the Terms of
Service first. So we built it, tested it, and **switched it off** with a setting: `STORAGE_CLEANUP_ENABLED=false`.

Code that is finished but waits behind a switch like this is called a **feature flag** (or feature switch). It lets us
release code safely and turn the feature on later, without a new release, once the legal side is ready.

**Safety rules in the clean-up itself:**

- warnings 30 and 7 days before;
- a full data export made *before* anything is removed;
- never files that are still in use (an open repair, an unfinished stocktake) or that are less than 30 days old;
- one file per short transaction, so a crash in the middle can resume without removing anything twice. This property
  is called **idempotency**: running the same step twice gives the same result as running it once.

**Where to look.** [guides/21-plans-and-billing.md](guides/21-plans-and-billing.md) ("After 12 months over the limit"),
decision ED-94.

---

## 13. Push notifications on the phone

**What it is.** A push notification is a message that appears on a phone's lock screen even when our app is closed.
Our server cannot reach a phone directly. Phones only accept notifications from their maker's service:

- **APNs**, the Apple Push Notification service, for iPhones;
- **FCM**, Firebase Cloud Messaging, Google's service, for Android.

**Expo's push service** sits in front of both. We send one message to Expo, and Expo passes it to Apple or Google. So
we write the code once, not twice.

**How it works in our product.**

1. The person turns on "Notifications on this phone" in the app (Me). Only then does the phone ask for permission.
2. The phone gets a **push token** from Apple or Google, through Expo. This is an address for *this app on this phone*.
   The app sends it to our server, which stores it **encrypted**.
3. When something happens (an asset checked out to them, a loan overdue), the worker sends the message to Expo, 100 at
   a time, and retries if Expo is busy.
4. Expo first answers with a **ticket** ("received"). A few minutes later we ask for the **receipt** ("delivered", or
   "this phone no longer exists"). If the phone is gone, we delete its token.
5. Signing out, deleting the account or erasing the person deletes the token too.

**Privacy.** A lock screen can be seen by anyone nearby, and the text passes through Apple's and Google's servers. So a
notification says only *what kind* of thing happened ("An asset was checked out to you"), never the asset's name or a
person's name. Tapping it opens the app, which loads the details after sign-in.

**Opt-in.** It is off until the person turns it on. They then choose the kinds on the web: urgent ones are on, reports
and digests off. Respecting people's attention is part of good design, and app stores check for it.

**Where to look.** [apps/api/src/push/](../apps/api/src/push/), the guide
[guides/29-phone-notifications.md](guides/29-phone-notifications.md), decision ED-95.

---

## 14. The App Review demo organisation

**What it is.** Before Apple and Google publish an app, a human reviewer tries it. Our app needs a sign-in, so we must
give them a working account with realistic data. Otherwise the app is rejected.

**How it works in our product.**

- One command, `demo:review-tenant`, creates (or resets) a special organisation full of demo assets. It works only for
  the organisation marked as the review organisation and refuses any other.
- The reviewer signs in as an **Asset manager**. They can try everything a normal user does, but they cannot buy a
  plan, invite people, make API keys or change the organisation's settings. They cannot see any other organisation.
- The command also prints a one-page **PDF sheet** with the steps, a QR code to sign in, and 6 label QR codes to scan,
  so the reviewer can test scanning without our physical labels.
- An optional nightly job resets the data, so every reviewer starts from the same clean state.

**Why the reset is "idempotent".** Running it twice gives the same result as running it once, and it keeps the
reviewer's password unless you ask for a new one. You can run it at any time without breaking anything (see lesson 12).

**Where to look.** [apps/api/src/app-review/](../apps/api/src/app-review/),
[engineering/store-readiness.md](engineering/store-readiness.md) section 6.

---

## 15. Usage views: counting cheaply, then rolling up

**What it is.** The operator console now shows, for every organisation, how many requests it makes, how many fail, how
fast it is served (p95), its slowest routes and its background jobs. It also ranks the busiest organisations.

**Counting in memory, writing once a minute.** Writing a database row for every request would double the work of the
database. Instead, each process (api, worker, scheduler) keeps the counts **in memory**, per organisation and per hour.
Every 60 seconds it adds them to the database in **one transaction**. Counting costs about half a microsecond per
request. Several processes can add to the same row safely, because each one locks the rows in the same order before
adding. Taking locks in a fixed order is the standard way to avoid **deadlocks**, where two processes wait for each
other forever.

**p95 from a histogram.** To know the p95 exactly, you would have to keep every request's time. Instead we keep a
**histogram**: 12 buckets ("under 5 ms", "5-10 ms", "10-25 ms", ... "over 10 s") with a count in each. From the buckets we can work
out the p95 closely enough, and the data stays tiny however many requests there are.

**Roll-ups.** Detailed hourly rows are kept for 30 days. Every hour a job adds them into **daily** rows, which are kept
for 13 months. Old detail is thrown away, but the long-term trend stays. Most monitoring systems store data this way.

**Cardinality.** In monitoring, *cardinality* means how many separate series (lines on a chart) a metric has. A metric
labelled with every organisation's id could create 10,000 lines and overload Prometheus. So the Prometheus gauges are
off by default and, when on, show only the top N organisations (at most 50). The full detail lives in our own database
tables instead.

**Privacy.** We store route *patterns* like `/v1/assets/{id}`, never real URLs, IP addresses, user ids or emails.

**Where to look.** [engineering/monitoring.md](engineering/monitoring.md) section 3a,
[engineering/operator-console.md](engineering/operator-console.md) section 7b, decision ED-96.

## 16. Stripe next to Paddle: seller or Merchant of Record, and webhook signatures

**What it is.** Stripe is a payment company: it takes a customer's card payment and, with **Stripe Billing**, charges
the card again every month or year. Since 0.8.7 customers outside India can pay through Stripe, next to Paddle.

**Seller or Merchant of Record: who sells?** When you buy something, one company is legally **the seller**: it issues
the invoice and owes the sales tax (VAT, GST). With **Paddle** (lesson 7) Paddle is the seller, a *Merchant of
Record*: it buys the plan from us and resells it, so it charges, files and pays the customer's local tax, and its
invoice is the one that counts. With **Stripe** we stay the seller: Stripe only moves the money. So **we** issue the
invoice for every Stripe payment, and any foreign tax is ours to register for and file. That is why our invoice system
makes an invoice for each Stripe payment (for a customer abroad, an "export of services" without Indian GST), and why
Stripe's own invoice emails are switched off: a customer must never get two different invoices.

**Stripe Tax.** Stripe can work out the right tax for the customer's country and add it at checkout. It only does that
where we have told it we are registered. It does not file the tax for us. Our invoice then shows that tax on its own
line. Think of it as a calculator, not an accountant.

**Example.** A school in Germany pays our Starter plan, USD 100 a month. Through Paddle: Paddle charges USD 119 (19%
German VAT), sends Paddle's invoice and pays the VAT to Germany. Through Stripe with Stripe Tax off: Stripe charges USD
100, we issue invoice AT/2627/00042 for USD 100 (export, no GST). Through Stripe with Stripe Tax on (and a German
registration): Stripe charges USD 119, our invoice shows USD 100 plus "VAT 19% (DE): USD 19", and we file that VAT.

**Webhook signatures.** When something happens at Stripe (a renewal was paid, a card failed), Stripe sends our server a
message: a *webhook*. Anyone could send a fake message to that address, so Stripe **signs** each one. It takes the
message and the time, mixes them with a secret only Stripe and we know (the *signing secret*), and sends the result in
a `Stripe-Signature` header: `t=1766052000,v1=5257a8...`. We do the same calculation (HMAC-SHA256) and compare. A
different result means a fake or a changed message: refused. A time more than 5 minutes old means a replayed old
message: refused. While a secret is being changed Stripe sends two signatures (`v1=...,v1=...`), and either may match.
Even a genuine message is never trusted for amounts: we ask Stripe's API for the current state, so messages that arrive
twice or in the wrong order change nothing.

**Where to look.** [engineering/payments.md](engineering/payments.md) section 12, decision ED-99 in
[engineering/decisions.md](engineering/decisions.md), `apps/api/src/billing/adapters/stripe.ts`,
`apps/api/src/billing/stripe/signatures.ts`, [INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md) section 2.4.

## 17. Sign in with Google or Microsoft: OAuth, OpenID Connect, PKCE and ID tokens

**What it is.** People can press **Sign in with Google** or **Sign in with Microsoft** instead of typing a password.
Google or Microsoft checks who they are and tells us. We never see their Google or Microsoft password.

**OAuth and OpenID Connect.** *OAuth* is the standard way for one website to get permission from another ("let this
app read my calendar"). *OpenID Connect* (OIDC) is a small layer on top of OAuth that answers only one question:
**who is this person?** We use OIDC: we ask for nothing but the person's identity, email and name (the scopes `openid
email profile`), never their mail, files or calendar.

**The redirect dance.** (1) The person presses the button; our server prepares the trip and sends the browser to
Google. (2) The person signs in at Google (their password, their phone prompt) and agrees. (3) Google sends the browser
back to our page `/auth/callback/google/` with a one-time **code** in the address. (4) Our server sends that code,
together with our app's **client secret**, directly to Google and gets back an **ID token**. The code alone is useless to
a thief: only our server, with the secret, can exchange it, and only once.

**PKCE ("pixie").** Before step 1 our server invents a long random secret (the *verifier*) and sends Google only its
fingerprint (a hash, the *challenge*). In step 4 it shows the verifier itself. Google checks that it matches the
fingerprint. So even somebody who stole the code on the way back cannot use it: they never had the verifier.

**State.** A random value we send in step 1 and expect back in step 3. It is also kept in a sealed cookie in the
person's own browser. If they do not match, somebody tried to push *their* sign-in into *your* browser (a "login CSRF"
attack), and we refuse. The cookie works once and for 10 minutes.

**Nonce.** Another random value we send in step 1; Google writes it *inside* the ID token. We check it is ours, so an
old ID token cannot be replayed.

**The ID token.** A small signed document (a *JWT*) from Google that says: "this is user number 1234 (`sub`), their
email is ana@school.org, the email is verified, this was issued for Axemtra (`aud`), at this time, valid until
then (`exp`)". We check every line: who issued it (`iss`), that it is for us, that it is not expired, that the nonce is
ours, and above all **the signature**.

**JWKS and key rotation.** Google signs ID tokens with a private key and publishes the matching **public keys** at a
web address (the *JSON Web Key Set*, JWKS). We download them, keep them for an hour, and check each token's signature
with them. Every token says which key signed it (`kid`). Google changes its keys from time to time (*rotation*): when a
token names a key we do not have, we download the list again (at most once a minute). A token signed by anyone else
fails the check.

**Why we never trust an unverified email.** Anyone can create a Google or Microsoft account and type someone else's
email into it. If we linked accounts by email alone, a stranger could sign in to your account. So we link by email only
when the provider **proves** the person owns it: Google's `email_verified`, Microsoft's `xms_edov` ("the email's domain
is verified by its owner"). For Microsoft this matters most: the administrator of *any* Microsoft directory can set any
email on their users, so without `xms_edov` we never link by email. After the first link we recognise the person by
the provider's own number for them (Google's `sub`, Microsoft's directory and object ids), not by the email, which can
change.

**Why our two-step verification is still asked.** Google or Microsoft replaces only the *password* step. If your login
has two-step verification turned on with us, we still ask for its code. We cannot see whether Google asked for a second
factor, and an attacker who got into the Google account should not get into Axemtra too.

**What we keep.** Only "this login is linked to Google account number 1234", the email at that time and how the link
was made. We never keep Google's or Microsoft's tokens.

**A simple example.** Ana's school uses Google Workspace. She presses **Sign in with Google**, picks her school
account, and is in. The first time, because Google says her email is verified and it matches her login, the two are
linked; next time it works even if the school renames her email. Her colleague has two-step verification on: after
Google, he still types the 6-digit code from his authenticator.

**Where to look.** Decision ED-98 in [engineering/decisions.md](engineering/decisions.md); the code in
`apps/api/src/auth/federated/oidc.ts` (the checks) and `apps/api/src/auth/federated.service.ts` (the rules); the stand-in
provider for tests in `apps/api/test/support/fake-oidc.ts`; the user guides [22](guides/22-sign-up.md) and
[7](guides/07-people-and-logins.md).

## 18. Settings you can change while it runs: encrypting them, and testing before switching on

**What it is.** Until now, values like the mail account were *environment variables*: text the server gives a program when
it starts. A program reads them once, so every change needed a redeploy. Now the operator console has a **Settings** page
that keeps some of them in the database, and the running programs pick up a change by themselves.

**Why we need it.** Changing a logo or a mail password should not need Coolify access or a restart.

**How a running program notices a change.** Our server is three programs: the *api* answers the apps, the *worker* sends
mail and does slow work, the *scheduler* starts timed jobs. Each looks at the settings again every 20 seconds. Asking
again and again like this is called *polling*. It is simple, and it repairs itself: a program that missed one look sees
the change at the next. A setting you leave empty still comes from the environment (the *fallback*).

**Encryption: why a stolen database copy is not enough.** The mail password must be stored, because we send it to the mail
server each time; so it cannot be *hashed* like your users' passwords (a hash cannot be turned back). We *encrypt* it: a
key turns it into unreadable bytes, and the same key turns them back. The **master key** is a file on the server, not in
the database, so a copy of the database alone shows nothing. We also tie each secret to its place ("this belongs to the
email settings"): copied to another row, it does not open. The page shows only the last 4 characters, enough to see
*which* password is stored.

**Who may read it.** The database has several users, called *roles*. The role that answers customers' requests cannot
read these secrets at all, not even encrypted. Only the operator role can. If somebody found a hole in a customer page,
the mail password would still be out of reach. This is called *least privilege*.

**Why a test comes before switching on.** A wrong mail password does not show up at once: sign-up links and password
resets just stop arriving, and you hear it from customers. So a new account is a **draft**. You send yourself a test
email through it, and only then can you switch it on. If you change one letter after the test, you test again, because
the test was for the old values.

**Why it stops instead of guessing.** If a program cannot read your mail settings, it does not quietly use the old
account: customers would get mail from the wrong sender, and nobody would notice. It writes an error in the log, and mail
waits and is tried again. For the logo it is the other way round: showing the default logo does no harm.

**A simple example.** You move from one mail provider to another. In Settings > Email you type the new account and press
**Save account**: customers still get mail through the old one. **Send a test email** says "The mail server did not accept
the user name or the password". You correct it, test again, the email arrives, you press **Switch on**. Within a minute
all mail goes through the new provider, and nothing was restarted.

**Where to look.** Decision ED-101 in [engineering/decisions.md](engineering/decisions.md); the page's guide in
[engineering/operator-console.md](engineering/operator-console.md) section 7c; the code in
`apps/api/src/service-settings/service-settings.ts` (what is in force) and
`apps/api/src/operator/operator-settings.service.ts` (saving, testing, switching on).

## 19. One program, three processes: why a job can pass its tests and fail on the server

**What happened.** In 0.8.8 we found that saved cards would never have been charged on a real server. The code was right
and its tests passed. It failed only in the place where it really runs.

**What a process is.** A process is one running copy of a program. Our server runs the same code three times, with three
different roles: the **api** answers requests, the **worker** does background tasks (emails, exports), and the
**scheduler** starts work at set times (the hourly renewals).

**Why they are not equal.** Each process gets only the database connections it needs (*least privilege*, lesson 18). The
connection for the sign-in tables was given to the api only. Later we put the billing rows next to those tables, and the
renewals into the scheduler: a job on one side, its data on the other, and no connection between them.

**Why the tests did not see it.** They called the renewal code inside an api process, which has the connection. It is
like testing a key in the shop's door and never in your own. The new test starts a real scheduler and runs the job there.

**Fail loudly.** The setting is now *required*: a scheduler without it stops at once with a clear message. That sounds
worse than carrying on, but it is better: you see a program that does not start on the first day; renewals that are
quietly skipped you notice only when the money is missing.

**A simple example.** A customer on the Starter plan pays on 1 January with a saved card. Two days before 1 February the
scheduler asks the payment company to charge the card again, writes the invoice and moves the plan on by a month. Before
the fix, that hourly job stopped at its first step.

**Where to look.** Decision ED-61 (its amendment of 2026-12-21) in [engineering/decisions.md](engineering/decisions.md);
the connection in `apps/api/src/identity/identity.module.ts`; the test in
`apps/api/test/billing/scheduler-role.e2e.test.ts`.

## 20. Where files live: buckets, signed links and CORS, and moving them safely

**What a bucket is.** Photos and documents are not in the database. They are in *object storage*: a service that keeps
files, each under a long name (its *key*), in one big container called a *bucket*. Cloudflare R2 and Amazon S3 both offer
this and speak the same language, so our code works with either. The database only remembers which name belongs to which
asset. The bucket has no real folders; `tenants/<organisation>/2026/<file>` is just a name with slashes in it.

**Signed links.** The bucket is private. When somebody opens a photo, our server checks that they may see it and then makes
a *signed link*: the file's address with a signature that only our secret key can make, valid for two minutes. The browser
fetches the file with it directly from the bucket. Our server never carries the heavy file, and a copied link is soon
worthless.

**CORS: the bucket's guest list.** A browser does not let the page of one website talk freely to another. Our page is
`app.axemtra.com`; the bucket is at Cloudflare or Amazon. Before an upload the browser asks the bucket: "May a page from
app.axemtra.com send files here?" The *CORS rule* is the bucket's answer. Without it every upload from a browser fails,
although the key is right.

**Content Security Policy: our own guest list.** The other way round, our page tells the browser: "Only load files from
these addresses" (lesson 4). So a bad script cannot send data to a stranger. After a change of the storage this list must
change too, so the web server now asks the api for it every 20 seconds.

**Why the test runs in your browser too.** Our server is not a browser: it needs no CORS rule, so its own test passes even
when every customer's upload would fail. Only a real browser can prove it. That is why the page uploads a small file from
your own computer.

**Why the switch can be refused.** The database remembers names, not places. If we switch to a bucket where the files are not,
every photo is gone from the screen, although nothing was deleted. So the server first looks for up to 200 of the files in
the new bucket. One missing file stops the switch. This is a *safety net*: it catches "nobody copied the files" and "one
customer was forgotten", but 200 of a million is not a proof. The proof is the full comparison the developer makes.

**Why there is no "use the old one if it fails".** That sounds helpful. But then new photos would land in the old bucket
for ten minutes, and nobody would know which file is where. Waiting is better than two half-full places.

**A simple example.** You move to a new office.

1. You rent it and check that the key opens the door (the server's test).
2. You check that your visitors can get in too, not only you (the browser's test).
3. The movers bring all the folders while people keep working in the old office.
4. On a quiet evening they bring the last ones and compare the lists.
5. You put the new address on the door (switch on).
6. You keep the old office for 35 days, in case something was forgotten. In its cellar are the backups: they were never part
   of this move, so you do not give that building away.

**Where to look.** Decision ED-102 in [engineering/decisions.md](engineering/decisions.md); the page's guide in
[engineering/operator-console.md](engineering/operator-console.md) section 7d; the move in
[engineering/runbooks/move-files.md](engineering/runbooks/move-files.md); the code in
`apps/api/src/operator/storage-check.ts` (the three steps) and `apps/api/src/platform/service-storage.ts` (the one storage
everything uses).

## 21. A static site that still shows something that changes

**What it is.** Our website and our documentation are *static*: every page is made once, when we build the site, and then
sent to each visitor as it is, like a printed leaflet. The web app is different: it asks our API for fresh data while you
use it. A static site is fast, cheap and hard to break, because there is nothing to calculate and no database to wait for.

**Why we need more.** You can now change the logo and the browser tab icon in the operator console at any moment. A
printed leaflet does not change by itself, and building both sites again for a new picture would take minutes.

**How it works in our product.** A small program, the site's own *server*, hands out the pages. Once a minute it asks the
API: "which logo and which icon?" It keeps the answer in its memory and gives it to every visitor. This has three parts:

- **The server asks, not the visitor's browser** (*server-side fetch*). The visitor's browser talks only to the website, so
  the page needs no extra program and no extra permission.
- **A cache** is a copy kept close by. A thousand visitors in a minute cause one question to the API, not a thousand.
  The price is a small delay: a new logo needs up to about a minute and a half to appear.
- **Keep the last good answer.** If the API is down, the server goes on showing the logo it already has. A visitor never
  waits for the API and never sees a broken page because of it. The server also checks each answer (is it really a
  picture, is it small enough?) and ignores a wrong one.

**The browser has a cache too, and it surprised us.** Chrome remembers the tab icon of an *address*. We tried one address
that never changes: after a new icon, Chrome kept the old one and did not even ask, also after a restart. So the address
now contains a fingerprint of the picture. Another picture has another address, and Chrome must fetch it.

**A simple example.** A shop has a printed price list and one small board: "Today's soup". The waiter looks into the
kitchen now and then and writes the soup on the board; guests read the board and do not walk into the kitchen. If the
kitchen door is stuck, yesterday's soup stays on the board, which is better than an empty one. The price list is the
static page, the waiter is the site's server, the kitchen is the API, the board is the cache.

**Where to look.** Decision ED-103 in [engineering/decisions.md](engineering/decisions.md); the code in
`scripts/lib/service-branding.mjs`; its tests in `apps/site/src/lib/service-branding.test.ts` show each kind of trouble
(API down, slow, or sending something wrong).

## 22. Sharing a small server: memory limits, and an image registry

**What it is.** Our test version runs on a server where other people's projects already live. Two ideas make us a good
neighbour: every program of ours has a **memory limit**, and we **build our programs somewhere else**.

**Memory limits.** Each of our programs runs in a *container*, a closed box. We write on each box how much memory it may
use; ours together may use 3.9 GB at most. A program that wants more than its limit is stopped by the system. This is called
an *OOM kill* (out of memory), and Docker then starts it again. That sounds hard, but without a limit one hungry program
takes the memory of everybody, and the system may stop somebody else's.

- **A limit must fit the real need, so we measured.** The virus scanner uses about 1 GB all day. But once a day, during its
  update, it needed 1.6 GB for a few seconds, and a limit of 1.5 GB stopped it. We saw this only because we ran a real update.
- **Programs must know their limit.** Our api runs on Node.js, which cleans up unused memory only when it thinks it is
  time (*garbage collection*). We tell it "clean up at 320 MB" when its box has 512 MB. PostgreSQL gets a cache that
  fits its box.
- **Swap** is disk space used as slow extra memory. It hides such short peaks; a server without it shows them at once.

**An image registry.** An *image* is a finished, packed program, ready to start. Making one takes 2-3 GB of memory and all CPUs
for minutes. So GitHub makes them, after all tests have passed, and puts them on a shelf, the **registry** (`ghcr.io`).
The server only takes them from the shelf. Each image has a label (*tag*): the id of the commit it was made from. So we
always know what runs, and going back means writing the old id again.

**A shared network is a shared corridor.** Coolify offers one network to all projects of a server. On it a program calls
another one by its short name, for example `api`. If two projects have an `api`, sometimes the wrong one answers. We tried
it, and it happened. So we stay in our own rooms, with one private door between the app and its database.

**A simple example.** You rent a corner in a shared kitchen. You cook the big meals at home (GitHub builds), bring them in
labelled boxes (image and tag) and only warm them up there (the server pulls). You may use two shelves of the fridge
(the memory limit). And you do not shout "waiter!" in the corridor, because the neighbour's waiter may come too.

**Where to look.** Decision ED-104 in [engineering/decisions.md](engineering/decisions.md); the steps and the measured numbers in
[engineering/runbooks/deploy-coolify.md](engineering/runbooks/deploy-coolify.md) section 17; the limits in
`deploy/coolify/small-server.mjs`.

## 23. Security fixes without surprises: a dated package snapshot, retries, and checking what arrived

**What it is.** Three small habits that keep an image both safe and predictable.

**A dated snapshot of the packages.** Our database image is built on Debian Linux. Debian publishes security fixes almost
every day. If the build simply took "the newest", two builds a day apart could contain different programs, and a fix
released an hour ago would go in untested by anybody. So the build reads Debian's archive **as it stood on a fixed date**
(`snapshot.debian.org`, the date in `DEBIAN_SNAPSHOT`), at least two weeks back, the same rule as for every new
package of ours. Every build then has exactly the same packages, and we move the date forward on purpose. A fix younger
than the date waits, with a written, expiring exception that says why it cannot hurt us meanwhile.

**Fewer programs, fewer findings.** The scanner (Trivy) found 30 problems in one tiny helper, `gosu`, which only switches
from the administrator to the `postgres` user at start-up. Debian already contains a program that does the same,
`setpriv`, and Debian keeps it updated. So we deleted the helper and use Debian's. Same behaviour, nothing extra to watch.

**Retry, explain, check.** Uploading an image to the registry can fail for a moment, like a phone call that drops. The upload
now tries again (after 15, 30 and 60 seconds), and if it still fails it writes **why** on the job's page. When it says it
succeeded, we ask the registry "do you really have it?" and compare the fingerprint (*digest*) of what we sent with what it holds.

**A simple example.** Ordering spare parts: you order from the catalogue of a fixed date, so every order is the same part;
when a delivery fails the courier comes back later and leaves a note why; and when the parcel arrives you check the part
number before you sign.

**Where to look.** `docker/backup/Dockerfile` (the snapshot date and the `setpriv` helper `docker/backup/gosu`);
`scripts/ci/push-image.sh`; [engineering/ci.md](engineering/ci.md) section 3; AUDIT B.146.

## 24. Sign in with Google in a phone app: the system browser window and a hand-off

**What it is.** The way a phone app lets people sign in with Google or Microsoft without ever touching their Google or
Microsoft password. It is the same sign-in as on the website (lesson 17), with two new parts: **a browser window the app
cannot look into**, and **a hand-off** from our web page back to the app.

**Why not a page inside the app?** An app can show web pages inside itself (a *web view*). But then the app could read
everything typed into that page, including the Google password. Google and Microsoft refuse sign-ins in web views for
that reason. The rule for phone apps (RFC 8252, "OAuth 2.0 for Native Apps") is: open the **system's browser window**.
On an iPhone it is *ASWebAuthenticationSession*, on Android *Custom Tabs*. It is the real browser, with the address
bar and the person's saved Google sign-in, and the app cannot see inside it. We open it with `expo-web-browser`.

**The way back: a hand-off.** Google sends the person back to the address we registered: our website's page
`/auth/callback/google/`. We did not register anything new for the phone, so the phone's sign-in comes back to the same
page. How does the page know it is a phone's sign-in? The random **state** value of a phone's sign-in starts with `m.`.
For such a state the page does nothing itself: it passes Google's one-time code on to the app's own address,
`assettracker://auth/federated?code=...&state=...`. The phone sees that address, closes the window and gives the address
to our app. If the phone does not switch by itself, the page shows a **Return to the app** button with the same address.

**Two locks (PKCE twice).** Lesson 17 explained PKCE: a secret *verifier* and its fingerprint. Here there are two pairs,
each guarding one door. The **server's** pair guards Google's code: only our server, with its verifier and the client
secret, can turn that code into an ID token. The **app's** pair guards *our* one-time code, the one that becomes the
phone's tokens: only the app that started, with its own verifier, can use it. The app also holds a sealed **flow** (an
encrypted note only our server can read) that it sends back with Google's code. Another app that grabbed the
`assettracker://` address would get Google's code, but not the sealed flow and not the app's verifier, so it could do
nothing with it.

**Used once.** On the website a cookie carries the flow, and the server deletes the cookie after one use. The phone
sends the flow in the request body, which the server cannot delete. So the server writes down "this flow is used"
(a short record in a table it already has) before it asks Google, and refuses the same flow a second time.

**A simple example.** A hotel key card. Reception (our server) prepares a card (the sealed flow) and gives it to you (the
app). You walk to the security desk in the lobby (Google, in the system window), who checks your passport and gives
you a stamp (the code). The lobby's porter (our web page) sees the colour of your card (the `m.` in the state) and
sends you back up to your room (the app) instead of to the lobby bar. You show the stamp and the card together at
reception, and the card is punched so it cannot be used again.

**Where to look.** Decision ED-105 in [engineering/decisions.md](engineering/decisions.md); the app's side in
`apps/mobile/src/lib/auth-client.ts` (`signInWithProvider`) and `apps/mobile/src/screens/SignInScreen.tsx`; the hand-off
in `apps/web/src/app/auth/callback/federated-callback.tsx` and `apps/web/src/lib/auth/app-handoff.ts`; the server's side in
`apps/api/src/auth/federated.service.ts` (`startMobile`, `callbackMobile`); the tests in
`apps/api/test/auth/federated-mobile.e2e.test.ts`; AUDIT B.148.

## 25. Numbering systems: why Bengali needs -u-nu-latn

**What it is.** A *numbering system* is the set of symbols a language uses for the numbers. English uses the digits
0 1 2 3 4 5 6 7 8 9, called **Latin** (or "Western") digits. Bengali has its own ten digits, ০ ১ ২ ৩ ৪ ৫ ৬ ৭ ৮ ৯. Hindi
(Devanagari) has ० १ २ ३, Arabic has ٠ ١ ٢ ٣. They are different *characters* in Unicode, not different fonts: in
Unicode the Bengali digits live in their own block (U+09E6 to U+09EF), next to the Bengali letters, just as the Latin
digits are U+0030 to U+0039. The number is the same (১২ and 12 are both "twelve"), only the symbols differ.

**Why we need to care.** The browser's `Intl` library formats dates and numbers for a language and a country. For
`bn-IN` (Bengali, India) it picks the Bengali digits by itself: 1,234.50 becomes `১,২৩৪.৫০`. Many Bengali readers are
used to both. The founder decided that the product writes **Latin digits in Bengali too**, so that amounts, dates, asset
tags and serial numbers look the same in every language, can be compared and copied into a spreadsheet, and an
accountant who does not read Bengali can still read an invoice. A page that mixed `১২` and `12` would be the worst
result, so the rule must hold everywhere.

**How we do it: `-u-nu-latn`.** A language tag can carry extra wishes after `-u-` (the "Unicode extension"). `nu` means
*numbering system* and `latn` means Latin digits. So `bn-IN-u-nu-latn` says: "Bengali as written in India, but with
Latin digits". The month and day names stay Bengali; only the digits change. We keep this in **one place**: the function
`intlLocale('bn-IN')` in `packages/schemas` returns `bn-IN-u-nu-latn`, and every place that formats a date or a number
for a person asks it first. Other languages come back unchanged, so nothing changes for them. A short list,
`LATIN_DIGIT_LANGUAGES`, says which languages get the rule, so a future language is one more word in that list.

**Two more doors.** *Typing:* a Bengali keyboard types ০-৯. Our number fields turn any native digits into 0-9 before
they read the amount (`toLatinDigits`), so a person who types ১২৫০ gets 1250, not an error or a wrong number. *The
phone:* the phone runs its own JavaScript engine, Hermes, which is smaller than a browser's and may ignore
`-u-nu-latn`. So the phone also converts the finished text again (`latinDigitsFor`); on an engine that already did it
right, this changes nothing. Whether a real phone behaves is on the founder's list (FOUNDER-TODO).

**A simple example.** A shop sign-writer who is asked for a price list "in Bengali". The customer's wish: the words in
Bengali, the prices in the numbers the accountant uses. The writer's habit (the default) is to also write the prices in
Bengali digits. Adding `-u-nu-latn` is a note on the order: "words yes, digits no". And the writer who takes down a
phone order spoken in Bengali digits writes it down in the shop's usual digits (`toLatinDigits`).

**A related lesson from the PDFs.** Bengali letters are not just placed side by side: a vowel sign such as ি is written
*before* its consonant but typed *after* it, and consonants join into conjunct shapes (ক + ষ = ক্ষ). The program that
lays out the text (*shaping*) has to know these rules. Our PDF library does it well for our own texts (checked against
Chrome) but not for a few rare combinations in typed names, which is why AUDIT B.149 lists limits. Also, the Bengali
font has no Latin digits at all, so the numbers on a Bengali invoice are written in the Latin font (Noto Sans) next to
the Bengali words.

**Where to look.** Decision ED-106 in [engineering/decisions.md](engineering/decisions.md); `intlLocale`,
`toLatinDigits` and `LATIN_DIGIT_LANGUAGES` in `packages/schemas/src/languages.ts`; the phone's `latinDigitsFor` in
`apps/mobile/src/i18n/translator.ts`; the typed digits in `apps/web/src/lib/number-input.ts` and
`apps/mobile/src/lib/amount.ts`; the PDF font in `apps/api/src/billing/pdf-fonts.ts`; "Latin digits in Bengali" in
[engineering/translations.md](engineering/translations.md); AUDIT B.149.

## 26. Incoming webhooks: a URL that is a password

**What it is.** A *webhook* is a message one program sends to another by calling a web address. Guide 18 is about
webhooks that leave Axemtra for your own systems (lesson 16 showed the reverse: Stripe calling us). An **incoming
webhook** is the other side: Slack or Teams gives you a special address, and whatever is sent to that address appears as
a message in one channel. There is no user name and no password. **The address itself is the permission.** A long random part inside it makes it impossible to
guess, but anyone who sees it can post.

**A simple example.** A letterbox slot that opens straight onto the office notice board. You do not show an ID card to
use it; you only need to know where it is. That is convenient (no keys to manage) and dangerous (anyone who knows the
place can pin up a note, for example "click here to reset your password").

**So we treat the link like a password.**

- **We encrypt it** before it goes into the database. Somebody who gets a copy of the database, or a backup, sees
  scrambled bytes, and the key is kept elsewhere. A password we only need to *check* is stored as a one-way hash; this
  one we must *use* every time, so it is encrypted and can be opened by the server.
- **We never show it again.** The screens show only the last 4 characters, enough to tell two channels apart. A screen
  that shows the link would leak it in a screenshot, a screen share or a support session.
- **We never write it down** in logs, the audit log, error messages or the queue of jobs. Logs are read by more people
  and kept in more places than the database.
- **If it leaks,** you do not change a password: you delete the webhook in Slack or Teams, make a new one, and paste it
  into Axemtra.

**One more risk: we are the ones who call it.** A customer types an address and our server sends a request to it. A
dishonest person could type an address inside our own network and make our server knock on a door that is closed to the
outside. This is called **SSRF** (server-side request forgery). Every request to a customer's address therefore goes
through one guard that refuses private addresses and does not follow redirects.

**And the message itself.** In Slack, the text `<!channel>` pings everybody. If a stock item were named like that and we
copied the name as it is, one record could ping the whole team. So names are *escaped*: the special characters are
rewritten so that the app shows them as letters and does not act on them.

**Where to look.** Decision ED-108 in [engineering/decisions.md](engineering/decisions.md); AUDIT B.151;
`apps/api/src/notifications/channels/` (`dispatcher.ts` sends and pauses, `message.ts` escapes); the guard in
`apps/api/src/outbound/`; [guide 30](guides/30-slack-and-teams-alerts.md).

## 27. One-time links, and why opening a link must never press a button

**What it is.** A *one-time link* is a web address with a long random code (a *token*) in it, sent to one person by
e-mail. Whoever opens it may do one thing, once, without a password. Our invitation and password-reset mails work this
way, and now the receiver's confirmation does too.

**Why we need it.** A student or a teacher who is handed a Chromebook has no account in Axemtra. The link proves "this
reader got our mail" without asking them to make a password.

**The surprise: you are not the only one who opens your mail's links.** Many school and company mail systems *follow*
every link to check it for viruses, and chat apps follow links to draw a preview. If merely opening our link confirmed
the hand-over, a robot would "confirm" a laptop that nobody ever saw. So the two kinds of web request have two jobs:

- **GET** (opening a page) only **shows**.
- **POST** (pressing a button on that page) **acts**.

Robots open pages; they do not press buttons.

**A simple example.** A courier leaves a card at your door: "You have a parcel, come to the counter." Anyone may read the
card. The parcel counts as received only when you sign at the counter.

**How we keep the link safe.**

- **Hash only.** The database stores a one-way fingerprint (SHA-256) of the token, never the token. A stolen database
  cannot rebuild the link.
- **Single use.** Once answered, it cannot give a second, different answer.
- **Expiry.** It stops after 14 days, and earlier if the device comes back or a newer link is sent.
- **Guessing is limited.** After 60 wrong links from one network address in 15 minutes, we stop looking for a while.
- **It leaks in small ways if you are careless.** A browser may tell the next server the address of the page you were on
  (the *Referer* header), token included, and servers keep logs. The page therefore sends no Referer, and our API hides
  the token in its logs.

**Where to look.** Decision ED-109 in [engineering/decisions.md](engineering/decisions.md); AUDIT B.152;
`apps/api/src/lifecycle/receipt/receipt-links.ts`; the page in `apps/web/src/app/confirm-receipt/`;
[guide 31](guides/31-receivers-confirmation.md).

## 28. Seed data and resettable demo environments

**What it is.** *Seed data* is made-up but realistic data that a program writes into an empty system: sites, people,
devices, loans. A *resettable demo environment* is one such set you can spoil and then put back with one press.

**Why we need it.** An empty product sells nothing, and yesterday's demo leftovers ("test test 123") look worse. The
sales demo lets you click anything in a meeting, because afterwards it is the same again.

**A simple example.** A furniture showroom: visitors open drawers and move chairs, and each evening staff put
everything back where the floor plan says.

**Four ideas that make it work.**

1. **A deterministic generator.** "Deterministic" means the same input gives the same output. We do not roll dice:
   asset number 17 is always the same laptop in the same room. So you know what you will find in front of a customer,
   and a test can count it.
2. **Dates relative to the reset.** A fixed date such as "due 3 January" is stale a month later. The demo loans are due
   "today", "two days ago" or "in five days", counted from the moment of the reset.
3. **Keep list, not delete list.** To reset you can list what to delete, or what to keep and delete the rest. We list
   what to keep. When a new table is added next month, a delete list forgets it and old data survives; a keep list
   removes it without anybody remembering.
4. **Restore settings, not only data.** A visitor who switches the language to Arabic or renames the status "In stock"
   has changed the demo too. And our seed finds status labels by name, so one renamed label would break the next
   reset. So the reset writes settings and labels back as well.

**Why the reset runs in a background job.** Deleting data needs a powerful database account. We do not give it to the
part of the program that answers the internet. The button only leaves a note ("please reset"), and the *scheduler*, a
separate process with that account, picks it up. This is like a shop assistant writing a ticket for the person who has
the stockroom key. The screen asks every two seconds "done yet?".

**One honest limit.** A *transaction* means "all of it or none of it". Deleting and refilling use two different database
accounts, so they cannot be one transaction. We make each half all-or-nothing, retry the refill, and let a second press
repair what is left.

**Where to look.** Decision ED-110 in [engineering/decisions.md](engineering/decisions.md); AUDIT B.153;
`apps/api/src/sales-demo/reset.ts` and `apps/api/src/seed/seed.ts`; the
[runbook](engineering/runbooks/sales-demo.md); [guide 32](guides/32-sales-demo-organisation.md).
