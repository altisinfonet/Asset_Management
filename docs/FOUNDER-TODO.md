# What I need from you (founder to-do list)

Everything only you can do: accounts, money, legal texts, pictures, decisions and phone tests. Updated 2026-12-10
(released: v0.6.2; Razorpay payments built in test mode, unreleased 0.6.3). Grouped by **when it is needed**. Tick a box when it is done and tell me; anything
that ends in "send me" is a link or a file I put into the app.

The details behind each item are in [05_backlog.md](05_backlog.md) (the F-numbers), in
[engineering/store-readiness.md](engineering/store-readiness.md) (the store rules) and in [STATUS.md](STATUS.md).

## 1. Now: testing and small things (no deadline)

- [ ] **Create the sales demo on app.axemtra.com and turn on two-step sign-in** (ED-110, after the deploy of 0.8.13):
      Coolify > our resource > Terminal > the **scheduler** container:
      `node dist/cli/main.js demo:sales-tenant --email <an address you read>`. Save the password (shown once), sign in,
      turn on two-step verification (Account > Security), then try **Reset demo data** in the operator console once
      ([runbook](engineering/runbooks/sales-demo.md)).
- [ ] **A native French reviewer** (0.8.1, plan step 2): French is a careful first draft, shown as "Français (beta)"
      once you offer it (operator console > Languages). Ask a French speaker (France, Belgium, Switzerland, Canada or
      Africa) to check, in this order: the [French glossary](translations/glossary-fr.md) (asset = « équipement »,
      check out / in = « attribuer / restituer », loaner pool = « réserve de prêt », plan = « formule », licence
      seat = « poste »); then the web app in French (dashboard, assets, check-out, Settings, Plan and billing, sign-in
      and sign-up); then the e-mails (invitation, password, billing) and an invoice PDF (whether the GST invoice title
      stays « FACTURE » or must read "Tax invoice"); then the phone. Corrections are edits of the French files; send me
      the list, I apply it and untick Beta.
- [ ] **0.3.6 checklist steps 18-21** on the phone: the Update required screen
      ([m3-checklist.md, 0.3.6](acceptance/m3-checklist.md#036-checklist-the-app-redesigned)). You set
      `MOBILE_MIN_APP_VERSION` in `.env` and restart the API; the steps say how, and how to undo it.
- [ ] **Your 0.3.6 changes**: any issue or design change you find, send me.
- [ ] **iPhone runs** of the 0.3.4, 0.3.5 and 0.3.6 checklists (Android is done).
- [ ] **Delete two old pictures**: the two copies of `batman-profile.jpg` on that asset's **Attachments** tab (they are
      older than the automatic clean-up).
- [ ] **M5 acceptance run** (M5-UX-01): the [M5 checklist](acceptance/m5-checklist.md) on your stack, sections 0.5.3
      (reports, dashboard), 0.5.4 (audit log, webhooks) and 0.5.5 (API keys, developer docs). I ran every section
      automatically on 2026-12-09 ([run](acceptance/m5-checklist-run-2026-12-09.md): 133 OK, the 4 bugs fixed in
      v0.5.6); what is left for you is a look with your own eyes, and the phone steps.
- [ ] **Snipe-IT against a real Snipe-IT** (checklist section 0.5.2): yours, a partner's, or the public demo. My runs
      used our fake Snipe-IT. After it, I build the nightly Snipe-IT test (ED-71).
- [ ] **Confirm the M5 defaults** (built as recommended; a "yes" is enough, or tell me what to change):
  - audit log kept 36 months during the beta, per-plan limits in M6 (ED-73);
  - webhooks: skipped while paused, auto-pause after 50 failures, https only, log kept 3 months, Administrators only
    (ED-74);
  - API keys and rate limits: counted in PostgreSQL (no Redis), people on the screens not limited, 120 a minute for
    every organisation until the M6 plans, keys stop when their owner leaves (ED-75).
- [ ] **Rebuild your stack** after each release (`docker compose up -d --build`): it migrates, tops up the demo data
      and, for v0.5.6, gives the database more shared memory (the report fix) and pauses the demo webhooks once.
- [ ] **GitHub**:
  - verify `milan@altisinfonet.in` on the GitHub account, so the commits are credited;
  - turn on branch protection and the required checks on `main` (see [engineering/ci.md](engineering/ci.md));
  - look at the open Dependabot pull requests.
- [x] **Four decisions from the external bug report** (2026-12-04): "go with your recommendations"; built and
      released in v0.5.1.
- [x] **Docs site, npm package, deprecation promise** (ED-76, 2026-12-09): docs site and the `@assettracker/api-client`
      package published at launch (M6); the deprecation promise holds from 0.5.5 (12 months, shortened to 6 months on 2026-12-10).
- [ ] **Approve the design records** still marked PROPOSED: ADR 0003, 0004, 0005, 0006, 0007, 0008, 0009, 0011, 0012
      (in `docs/adr/`). A "yes, accepted" is enough.

- [ ] **The real payment checkouts under the new Content Security Policy** (0.8.5, ED-92): the app now blocks any
      script, frame or request it does not expect. I tested it with stand-ins served from the providers' real
      addresses, not with the real checkouts (no accounts here). Once per provider (Razorpay and PayU test mode, the
      Cashfree and Paddle sandboxes when you have them): open Settings > Plan and billing, start a payment, press F12
      and look at the Console for a red "Content Security Policy" message. Send me any you see (the blocked address is
      in the message); I add that address.
- [x] **Decide the Cloud web edge** (ED-92, decision 2): the new production web image (`web-static`, Node, all
      headers built in) behind Coolify, or Caddy with the header in ADR 0002. I recommend the image. **Taken as
      recommended (2026-12-17, ED-97):** the Coolify set-up uses the image for the app, the website and the docs.

**Left over from M2** (when you have the hardware and real files; F-02, F-09):

- [ ] A USB barcode scanner, label sheets and a printer: walk-through steps **17** (scanner) and **19** (print labels).
- [ ] A real asset spreadsheet and a Google Admin ChromeOS export (anonymised): step **28** (import within 30 minutes).
- [ ] Step **37** on a second real device, then the wrap-up
      ([m2-walkthrough.md](acceptance/m2-walkthrough.md)).

## 2. Before the first store builds (TestFlight and Play internal testing, M3)

Until these exist, the app runs only in Expo Go. They are the only thing blocking the real app builds.

- [ ] **Product name and main colour** (F-30). **Product name decided 2026-12-18: Axemtra, domain axemtra.com**
      (ED-100, final; the apps, mails, invoices, website and docs say Axemtra since 0.8.7). Still to do: a
      **trademark** search by the lawyer (India and the main markets; a web search on 2026-12-18 found no other
      product named Axemtra), the store name "Axemtra" (30 characters). The store id is decided: **`com.axemtra.app`** (iPhone
      and Android, 2026-12-18); it can never change after the first store upload. A phone with an old development
      build must uninstall it and install the new one (Expo Go is not affected). Main colour: still the placeholder
      teal.
- [ ] **Domain axemtra.com and business email** on it (F-03; domain decided 2026-12-18). Still to do: **buy it or
      confirm it is registered in the company's name** (not a person's), put its **DNS at Cloudflare** (the records
      are in the Coolify runbook, section 7), and create the **two mailboxes** (founder 2026-12-18: only these
      two): **`support@axemtra.com`** (customers, and also the contact for privacy requests, grievances and security
      reports; the apps already show it) and **`noreply@axemtra.com`** (send-only, the sender of our mails,
      `MAIL_FROM`). DNS records: `axemtra.com`, `app.` and `docs.` now; `status.` at launch (Better Stack);
      `files.` reserved, no record yet (runbook section 7). Apple asks for a website and a domain email.
- [ ] **Optional, later: a separate `security@axemtra.com`** (deep audit 2026-12-30, AUDIT B.166). From 0.8.14 the
      website's Security page and `/.well-known/security.txt` tell people to report a weakness to
      `support@axemtra.com` (founder 2026-12-30: no new address for now). When you want a separate one, create it as
      an alias or forward to your inbox and tell me; I change the two places. The `security.txt` file expires on
      **2027-12-30**: I set a new date before then (a test fails once it has passed).
- [ ] **Legal entity details** ready: registered company, address, bank account, tax IDs (F-04).
      Partly done (2026-12-23): the website footer and contact page now show **Altis Infonet Private Limited**,
      GP Block, Sector V, SDF Building, Module 335, 2nd Floor, Salt Lake City, Kolkata 700091 (the address the
      founder chose, 2026-12-23). CIN and GSTIN received 2026-12-29; the website footer and contact page show the CIN.
- [x] **D-U-N-S number** for the company (F-05): done (the Apple organisation account exists, founder 2026-12-16).
- [x] **Apple Developer Program**, organisation account (F-06): **exists** (founder 2026-12-16). Still to do: add me
      (or the Expo account) to App Store Connect with the App Manager role when the first iPhone build is made.
- [x] **Google Play Console**, organisation account (F-07): **exists** (founder 2026-12-16). Still to do: check whether
      Google asks for a 14-day closed test with 12 testers (new personal accounts do; organisation accounts usually
      not); if it does, we plan those 14 days; and give the release access for the first Android build.
- [x] **Expo account** (F-08): **done 2026-12-30**. The organisation **altisinfonets-team** (display name
      "altisinfonet's team") owns the project **Axemtra** (slug `axemtra`); `apps/mobile/app.json` names both and the
      project id, and `apps/mobile/eas.json` has the `preview` and `production` builds.
- [ ] **Test phones** (F-02): one low-end Android phone, one older iPhone, a current phone of each kind. The app needs
      **iOS 16.4 or later** and **Android 7 or later**.

## 3. Before sending the app to the stores (M6), but start the slow parts now

The lawyer and the pictures take the longest.

- [ ] **Privacy policy** (F-11, with India's data-protection law, F-31): written with the lawyer, published on a public
      web page on your domain (not a PDF, no sign-in). **Send me the link.**
      **Published 2026-12-29** at `/privacy/` (with the Terms at `/terms/`): the final texts, written by the
      engineering side from Indian law (DPDP Act 2023 and the DPDP Rules 2025), the GDPR and the facts of the product;
      English binding, the 6 translations for convenience. Still recommended: a lawyer's review before the paid launch.
      Grievance Officer: **done**, Neil Basu, Co-Founder (founder 2026-12-29), named in the policy.
- [ ] **Support**: a `support@` mailbox and a public help page (F-27). **Send me the link.**
- [ ] **The support mailbox and a help desk** (ED-83, Help and support, unreleased 0.6.7): the app shows and mails
      `support@axemtra.com` (the domain is decided); create that mailbox. If you want another address, tell me (I
      change it in one file, `packages/schemas/src/support.ts`, and set `SUPPORT_EMAIL` on the server). Choose where
      the messages land: a **shared mailbox** to start (my recommendation; every message has its reference SR-... in
      the subject) or a **help desk** that takes email in (Zoho Desk or Freshdesk) once several people answer. Also say
      if 5 messages per person an hour is right.
- [ ] **Account deletion**: agree with the lawyer how a person asks for their account to be deleted, and publish that on
      a page. Apple and Google may require it; it is not confirmed for accounts an organisation creates. My suggestion:
      a "Delete my account" row on Me that opens the page ("ask your administrator, or write to support").
      **Send me the link.** The page `/delete-account/` is published without its draft notice since 2026-12-29.
- [ ] **App pictures** (F-15). **Waiting for the logo (2026-12-31)**: the Play listing needs them before testing beyond
      internal testers (internal testing is published). **Send me the files**:
  - app icon, 1024 x 1024 PNG, no transparency;
  - Android icon in two layers (foreground and background);
  - Play icon, 512 x 512;
  - Play feature graphic, 1024 x 500;
  - a splash (start-up) image.
- [ ] **Two decisions**:
  - **iPad: yes or no?** Yes means iPad screenshots and checking the layout on an iPad. No means the app runs as an
    iPhone app on iPads.
  - **Public or unlisted** in the stores? Public: anyone can find it. Unlisted: only people with the link.
- [ ] **Store listing texts** (F-24): name (30 characters), subtitle (30), keywords (100, Apple), short description
      (80, Play), full description.
- [ ] **Screenshots** (F-24): iPhone 6.9" (for example 1290 x 2796), 1 to 10; Android phone, 2 to 8; iPad 13" if iPad is
      yes. Suggested set: Home, Scan with a card, Check out, Loan desk, Stocktake counting, Queue.
- [ ] **Store forms** (F-24). My draft answers are in
      [store-readiness.md, section 3](engineering/store-readiness.md#3-draft-privacy-answers-from-what-the-app-actually-sends);
      the lawyer confirms them:
  - Apple **App Privacy**;
  - Google **Data safety**;
  - the **age rating** questionnaires on both (expected 4+ and "Everyone");
  - at the first Apple upload, confirm the **encryption** answer ("no non-exempt encryption"; already set in the app).
- [ ] **Reviewer notes** (M6-MOBL-01, built in 0.8.5): once, Coolify > our resource > Terminal > the **scheduler**
      container (it alone has `RETENTION_DATABASE_URL`):
      `node dist/cli/main.js demo:review-tenant --sheet /tmp/app-review-sheet.pdf`. It prints the reviewer's
      email and password **once**; paste them, with the notes in
      [store-readiness.md section 6](engineering/store-readiness.md#6-app-review-the-demo-organisation-and-the-reviewer-notes-m6-mobl-01-ed-95), into App Store
      Connect (App Review Information) and Play Console (App access). Print the sheet if you want physical labels (copy it out from
      the server's terminal: `docker exec "$SCHED" cat /tmp/app-review-sheet.pdf > app-review-sheet.pdf`, with `SCHED` as in
      the [sales demo runbook](engineering/runbooks/sales-demo.md)). To
      reset the data every night, set `APP_REVIEW_TENANT_SLUG=app-review` and `APP_REVIEW_NIGHTLY_RESET=true` on the
      scheduler. A new password: add `--new-password` (it signs the reviewer out everywhere).
- [ ] **Phone notifications** (M6-MOBL-03, built in 0.8.5; free on Expo's plans). They cannot be tried in Expo Go on
      Android (Expo removed remote push from Expo Go in SDK 53), so they need a development or store build:
  1. ~~create a free **Expo account** and an EAS project~~ done 2026-12-30: the project id is in `app.json`
     (`extra.eas.projectId`), which the app needs to get a push token;
  2. Android: a Firebase project and its FCM V1 service account key, uploaded with `eas credentials`; iPhone: the APNs
     key, created by `eas credentials` from your Apple developer account (F-04);
  3. optional: an Expo **access token** with "enhanced push security" on, put in `EXPO_ACCESS_TOKEN` (or
     `EXPO_ACCESS_TOKEN_FILE`) on the API and worker;
  4. set `PUSH_ENABLED=true` on the API and the worker; then turn on **Notifications on this phone** in Me and send
     yourself a checkout to confirm a real notification arrives and opens the asset.
- [x] **Over-the-air updates** (F-08): **decided 2026-12-23: EAS Update, unsigned, on Expo's free plan** (option 1 of
  four; ED-107). Built with the store builds once the Expo account exists. Can be switched off with the next store
  build. Signed updates (Expo's Production plan, about $199/month) can be added later.
- [ ] **Turn on two-step login on the Expo account** as soon as it exists: with over-the-air updates, that account can
  change the app on people's phones.
- [ ] **After the app is live**: send me the App Store and Play page links, so Update required opens the right page.

## 4. Before the Cloud beta (M4: the first real organisations)

- [ ] **Slack and Teams, before launch** (ED-108; I tested only against fake servers):
  1. Add one real Slack channel and one real Teams channel (Workflows) in **Settings > Notification rules > Channels**
     and press **Send a test**. Then make a stock item named `*urgent* <!channel>`, set its minimum so it is low, and
     check the next morning summary: the name shows literally (no bold, no @channel ping), and Teams shows no stray
     backslashes (look at a tag like `CB-014` and at `(minimum 5)`).
  2. Check the Slack and Teams setup steps in [guide 30](guides/30-slack-and-teams-alerts.md) against the live apps,
     and tell me what differs.
  3. The channel texts in Hindi, Spanish, French, German, Arabic and Bengali are machine drafts: ask the native
     reviewers to read them.
- [ ] **5-10 design partners** signed up (F-10): K-12 schools, nonprofits, small IT teams.
- [ ] **Legal documents** with the lawyer (F-11): Terms of Service, Privacy Policy, data processing agreement,
      list of subprocessors, design-partner agreement, security disclosure policy.
      The Terms of Service must also say (your decision of 2026-12-10, ED-81, story M6-TOPS-05): an organisation that
      stays over the file storage of its plan for 12 months in a row, after warnings 30 and 7 days before and an offer
      of a full data export, has its oldest files removed down to the limit; until then nothing is deleted.
      **Send the lawyer [docs/legal/lawyer-brief.md](legal/lawyer-brief.md) first** (released in 0.8.5; AUDIT
      B.120): what the product is, our roles, the documents needed, the product rules the Terms must state, where the
      website drafts and the code disagree, and the questions for the lawyer and for you (its section 8). With it in
      `docs/legal/`: the data inventory, the subprocessor list, a Security page draft, the incident-response plan and
      the support process (all drafts for the lawyer).
      **2026-12-29:** the Terms of Service (with the refund policy: a full refund within 14 days of the first payment
      of a new subscription; renewals and plan changes not refunded unless the law or the Terms say so) and the Privacy
      policy are **published as final texts** (see "Privacy policy" in section 3; `LEGAL_TERMS_VERSION` 2026-12-29).
      Still to write: the **data processing agreement** document (DPA, with the SCCs; the Terms name "data processing
      terms" available by email), the design-partner agreement and the security disclosure policy. A lawyer's review
      of the published texts before the paid launch is still recommended.
      **0.8.5 (AUDIT B.121, ED-93):** the product gaps F-1 to F-3 and F-6 to F-9 are fixed with retention periods that
      are only PROPOSALS (sessions 90 days after they end, security log 12 months, operator audit 24, notifications 12,
      support messages 24, sign-ups 30 days, request logs 30 days). Ask the lawyer to confirm them (brief section 7
      question 6), whether existing accounts must accept the Terms again (question 14) and whether the device cookie of
      the New sign-in email needs consent (question 15); answer the brief's section 8 questions 9 and 10. When the
      Terms change, set `LEGAL_TERMS_VERSION` to the new date. When the server is set up, keep request logs 30 days at
      most ([runbook](engineering/runbooks/request-log-retention.md)).
- [ ] **Cancelling an organisation and the storage clean-up** (released in 0.8.5; ED-94, AUDIT B.122): confirm with
      the lawyer the 30-day window between a cancellation and the purge
      (`ORGANISATION_CANCEL_RETENTION_DAYS`), the 7-day last notice, the tombstone we keep after a purge (hashes of
      the slug and the name, no personal data) and the 12-month clean-up rule (lawyer brief question 10). Decide two
      things: whether a cancelled customer gets the data export from support (`tenant:export`, my choice) or by
      signing in read-only, and whether pictures may be removed by the clean-up (they are today). The clean-up is
      built but **off** (`STORAGE_CLEANUP_ENABLED=false`): switch it on only after the Terms of Service state the
      rule (F-11). The Terms published on 2026-12-29 do **not** state it (they say files are not deleted for being over
      the storage limit, and that such a rule would first come as a change of the Terms with notice): keep it off. The runbook is [organisation-lifecycle.md](engineering/runbooks/organisation-lifecycle.md).
- [ ] **Data protection, India DPDP Act** with the lawyer (F-31): our role, the privacy notice, breach reporting,
      the grievance contact, how long data is kept. The facts are in
      [docs/legal/data-inventory.md](legal/data-inventory.md) and
      [docs/legal/incident-response.md](legal/incident-response.md).
- [x] **Choose the cloud set-up** (F-16), discussed 2026-12-09. **Decided:** Coolify on one server in India
      (decision 35, 2026-12-10) with **PostgreSQL on the server itself** (founder 2026-12-18: "on the server itself for
      now; we will think later about a managed database"; ED-97). A managed database with a standby stays the later
      option for the paid launch (runbook section 16); the app code is the same either way.
- [ ] **Put the test version on the shared Coolify server** (ED-104, after 0.8.10 is on `main`; about two hours). Every click is
      in [engineering/runbooks/deploy-coolify.md](engineering/runbooks/deploy-coolify.md) **section 17**. Work only
      inside the project "Axemtra". In order:
  1. ~~Look, change nothing~~ (done 2026-12-21: Traefik, Coolify 4.7.13, 4.8 GB available with Ollama stopped; keep it stopped).
  2. **Change the Coolify password** that was sent in our chat, and turn on two-factor sign-in there.
  3. On GitHub: the five "Publish ..." jobs green, and the five packages **Public** (or tell me they must stay private).
     The first run (2026-12-21) could not upload `web` and `site`; the next run on `main` publishes them again, and a failed
     upload now says why on the job's page (AUDIT B.146). Use the commit id of a run where all five are green.
  4. ~~New secrets in the password manager; the R2 bucket `axemtra` with CORS and the clean-up rule~~ (done 2026-12-21; one token for
     files and backups during the test); the mail provider's `SMTP_URL`.
  5. The DNS addresses `app`, `@` and `docs` of axemtra.com to this server.
  6. The database resource, the first backup, then the app resource, then `smoke.sh`.
  7. Open the other projects on the server once: they must work as before.
  8. **When I tell you** (after the database image without its security findings is on `main`, AUDIT B.146): move the
     database resource to the new `DB_IMAGE_TAG`, in a quiet hour, with a backup first and the checks after: section 17,
     "A new database image". About 10 minutes; the app is away for about one.
- [ ] **Before the first real customer:** replace the R2 token (it was sent in our chat) with two new ones, files and backups;
      make the GitHub repository private (tell me first: Coolify and the images then need a sign-in); a server of our own.
- [ ] **Set up the Cloud server** (F-16, ED-97): the configuration is ready and tested on my machine; these are the
      things only you can buy or create. The full steps, with every click, are in
      [engineering/runbooks/deploy-coolify.md](engineering/runbooks/deploy-coolify.md). In order:
  1. ~~Confirm the database choice~~ **Decided 2026-12-18: PostgreSQL on the server itself** (ED-97). **No managed
     database to buy**: the database runs as its own Coolify resource on the same server, and we run its backups with
     pgBackRest to R2 (runbook section 5). A managed database is "later" (runbook section 16).
  2. **The domain** (decision 32; printed on every label, so final) with its DNS at Cloudflare (free plan).
  3. **A server in India** (size decided 2026-12-18, founder): **8 vCPU / 16 GB / 320 GB SSD**, Ubuntu 24.04, about $96 a month (e.g. DigitalOcean
     Bangalore), because the database now shares it (runbook section 3 has the numbers; that is still less than the
     earlier $48 server plus a $60 managed database). The smallest that works is 4 vCPU / 8 GB / 160 GB (about $48)
     only with GlitchTip outside (glitchtip.com) and a swap file: tight. **Turn on its automatic backups** (daily if offered,
     else weekly): with one R2 bucket they are the only copy of the database outside Cloudflare. Add my SSH key if
     you want me to do the set-up with you.
  4. **Cloudflare R2**: turn it on (needs a card; the first 10 GB are free) and create **one bucket, `axemtra`** (the
     client's choice, 2026-12-21): the files go to its folder `tenants/`, the database backups to `db-backups/`. Two API
     tokens for that bucket: one for the app (runbook section 6), one for the backups (section 5 step 1), and a
     lifecycle rule deleting the prefix `db-backups/logical/` after 35 days (never a rule without a prefix).
     Still to decide: a second copy of the files somewhere else (R2 has no versioning).
  5. **Two more secrets** in the password manager: the database superuser password and the **backup passphrase**
     (`openssl rand -base64 48`; without it no backup can be read: keep it next to the master key).
  6. **An e-mail sending service** (Amazon SES, Postmark or Brevo) with the domain's SPF, DKIM and DMARC records, and
     its SMTP user and password.
  7. **A password manager** (Bitwarden or 1Password) for the passwords and the master key the runbook tells you to
     generate. Never send them to me in chat: paste them into Coolify yourself.
  8. Then **install Coolify** (one command, runbook section 4) and we do the first deploy together: the database
     (runbook section 5), then the app (sections 8 and 9), then the checks (section 13) and, before the first pilot
     customer, a timed restore of the database on the real server (section 12).
- [ ] **Cloud account** in an India region (F-16): MFA, billing alarms, a budget. On AWS: create it on the **Paid** plan
      (new accounts get up to $200 in credits) and apply for **AWS Activate Founders** ($1,000, up to $5,000) with a
      business email on your own domain and a company website.
- [ ] **Email sending** (F-19): Amazon SES production access (or another provider) and the domain's email records.
      From 0.8.8 you can enter the account yourself in the operator console: **Settings > Email** > Save account > Send a
      test email > Switch on. No redeploy. Keep `SMTP_URL` in Coolify as the way back.
- [ ] **Check the new Settings once** (operator console, from 0.8.8, about 20 minutes):
  1. **Email**: with the real provider, send the test email and look at it in Gmail and in Outlook, on the computer and on
     the phone.
  2. **Branding**: upload the logo (PNG, at most 700 KB, readable on light and on dark), then look at the sign-in page,
     from 0.8.9 also the operator console, the website and the documentation site (after about two minutes), an email and, after the next payment, the invoice.
     From 0.8.9: upload the tab icon once more (a square picture is best), then on an iPhone open the web app in Safari,
     Share > Add to Home Screen, and look at the icon (AUDIT B.144).
  3. **General**: check the support address and, **with the accountant**, the company details for the invoices.
- [ ] **Check the new Storage tab with real accounts** (operator console, released in 0.8.9; about 30 minutes). It was
      tested with stand-ins only, not with Cloudflare or Amazon:
  1. **Cloudflare R2**: make a second key for the bucket you use, enter it in Settings > **Storage**, Save, Test, Switch on.
     Open a photo and upload one. This is also how you replace a key later.
  2. **Amazon S3, only if the client wants it**: compare the prices first (S3 charges for downloads, R2 does not). Make a
     test bucket in Mumbai and run the test: the first two steps must pass, the third must say that files are missing.
     That is right: nobody copied them.
  3. **Before a real move to S3**: Amazon then processes customers' data. Add it to the list of sub-processors and the
     privacy policy, and send customers the notice the contract promises (ask the lawyer). Then I copy the files with
     you, first as a rehearsal with two test buckets ([move-files.md](engineering/runbooks/move-files.md)).
  4. **Never delete the old bucket.** The database backups are in it.
- [x] **Final domain** (F-03): **axemtra.com** (decided 2026-12-18, ED-100). It is printed on every label, so it must
      not change after the beta. One domain is enough (decision 32): `app.axemtra.com` for every organisation (the
      app, the API and the QR codes), the website `axemtra.com`, `docs.axemtra.com` and `status.axemtra.com`;
      subdomains are free. Buying it, Cloudflare DNS and the mailboxes: section 2, "Domain axemtra.com".
- [ ] **Two settings on the Cloud server when the file storage is set up** (security review 2026-12-16, AUDIT
      B.109; I can do them with you): the virus scanner (clamd) runs with `AlertExceedsMax yes` and
      `AlertEncryptedArchive yes` (as in `docker-compose.yml`), and the files bucket's CORS rule allows the request
      header `if-none-match` (upload links now work once). Without the first, a file the scanner cannot check to the end
      is marked clean; without the second, browser uploads fail.
- [ ] **Monitoring accounts** (F-22): error tracking (Sentry), metrics, uptime checks, a status page, alerts to your
      phone.
- [ ] **Support routine** (F-27): response targets and incident message templates.
- [ ] **Decide** whether to get a security review before partners put real data in (F-29). Decision only. The internal review (2026-12, M4-SHA-04) **recommends yes**: a 3-5 day external test of the staging Cloud stack before the first partner's data, see [security-review-2026-12.md](engineering/security-review-2026-12.md) section 6, which also lists three smaller founder items (SR-14, SR-15, SR-17).
- [ ] **Business insurance** (cyber / tech E&O, F-28): before partner data is on the beta.
- [x] **Payment providers** (F-17): **several providers, managed in the operator console** (founder 2026-12-14,
      amends plan decision 33): Razorpay, Stripe, Cashfree and PayU; the operator adds, enables, disables and removes
      them, enters their keys there and sets which one is used (for example per currency). Providers **only receive
      payments**: plans, prices, renewals, grace, invoices and GST are ours. Renewals charge the saved card or UPI
      AutoPay mandate (RBI e-mandate rules: pre-debit notice, approval above Rs 15,000). Built for 0.7.0 (ED-85); your
      items are under "Payments of 0.7.0" below.
- [ ] **Razorpay business account** in the company's name: complete its verification (KYC: company documents, PAN,
      GSTIN, bank account) and ask for **recurring payments (card e-mandates and UPI AutoPay)** (and **international
      cards** if customers abroad should pay by card; ED-79 question 7). Razorpay Subscriptions are no longer needed.
- [x] **Razorpay test keys**: done; the payments are built on them (ED-79, unreleased 0.6.3) and the live check passed
      17 of 17 on 2026-12-10.
- [ ] **Try the payments in test mode**: the [M6 checklist](acceptance/m6-checklist.md), "Razorpay test mode" (about an
      hour: a test webhook, test plans with 1.00 INR test amounts, test cards and UPI ids). Then confirm the ED-79
      defaults (a "yes" is enough): no proration on Change plan (refund by hand on request), 7 days of grace after a
      failed payment, the soft limit (30 days, 20 % over) on paid card plans, subscriptions of 10 years. (Paid but
      unfinished sign-ups are now cancelled and refunded automatically after 7 days, ED-81 question 7.)
- [x] ~~**GST settings in Razorpay**~~: no longer needed from 0.7.0, our own GST invoices replace Razorpay's (see
      "For our GST invoices" above).
- [ ] **Live mode** (after the KYC, the company details and the prices): generate the **live keys** and add them in
      the operator console (**Payment providers > Add provider**, live mode); it shows the provider's own webhook URL
      (`https://<api host>/v1/billing/webhooks/<provider id>`) to set on the Razorpay dashboard with a secret
      ([engineering/razorpay.md](engineering/razorpay.md)). Keys are typed into the console only, never a chat or an
      email.
- [x] **Provisional prices** (decision 34, 2026-12-10): Starter ₹3,499 a month or ₹34,990 a year; Pro ₹10,999 a
      month or ₹1,09,990 a year (before GST). The test-mode plans exist; I create the live ones when the live keys
      arrive.

### Sign in with Google and Sign in with Microsoft (ED-98, released in 0.8.7)

Built and tested against a stand-in provider; each button stays hidden until its keys are set. Below, `<app host>` is
the app's address (`app.axemtra.com`). The keys go only into Coolify (variables marked **Locked**), never a chat or an
email. Do Google and Microsoft separately; each takes about 30 minutes (plus Google's brand check, a few days).
**From 0.8.8** you can enter the keys in the operator console > **Settings** > **General** instead of Coolify (steps "into
Coolify" below): no redeploy, stored encrypted, and the page shows the redirect address to copy.

- [ ] **Google** (Google Cloud Console, https://console.cloud.google.com, with the company's Google account):
  1. Top bar > project picker > **New project**: name it `Axemtra` (no organisation needed) > **Create**, and
     select it.
  2. Menu > **Google Auth Platform** (older screens: APIs & Services > **OAuth consent screen**) > **Get started**:
     App name `Axemtra`, User support email `support@axemtra.com` > Audience **External** >
     Contact email (yours) > agree > **Create**.
  3. **Branding**: the app logo (optional; a logo needs Google's brand verification), **Application home page**
     `https://axemtra.com`, **Privacy policy** `https://axemtra.com/privacy/`, **Terms of service**
     `https://axemtra.com/terms/`, **Authorised domains**: `axemtra.com` (the main domain, without `app.`). Save.
  4. **Data access** > **Add or remove scopes**: tick only `openid`, `.../auth/userinfo.email` and
     `.../auth/userinfo.profile` (all three are "non-sensitive", so **no Google security assessment** is needed) >
     Update > Save.
  5. **Clients** (older: Credentials > Create credentials > **OAuth client ID**): Application type **Web application**,
     name `Axemtra web`; **Authorised JavaScript origins**: leave empty; **Authorised redirect URIs**:
     `https://<app host>/auth/callback/google/` (exactly, with the final `/`; add the staging address the same way
     if there is a staging server) > **Create**.
  6. Copy the **Client ID** and **Client secret** into Coolify, the app resource > Environment Variables:
     `GOOGLE_OIDC_CLIENT_ID` and `GOOGLE_OIDC_CLIENT_SECRET`, both **Locked** > redeploy. The **Sign in with Google**
     button appears.
  7. **Audience** > **Publishing status**: press **Publish app** (to **In production**); in "Testing" only the test
     users you list can sign in, and their sign-in expires after 7 days. With only these three scopes Google does not
     need a full app verification; it checks the **brand** (name, logo, domains) when you publish, which takes a few
     days. Until then people see the app's domain instead of its name on Google's screen.
- [ ] **Microsoft** (Microsoft Entra admin center, https://entra.microsoft.com, with a work account of the company's
      Microsoft 365, or create a free Microsoft Entra tenant):
  1. **Identity** > **Applications** > **App registrations** > **New registration**: Name `Axemtra`; Supported
     account types **Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant) and
     personal Microsoft accounts (e.g. Skype, Xbox)**; Redirect URI: platform **Web**,
     `https://<app host>/auth/callback/microsoft/` (exactly, with the final `/`) > **Register**.
  2. From **Overview** copy the **Application (client) ID**.
  3. **Certificates & secrets** > **Client secrets** > **New client secret**: description `Coolify`, expiry **24
     months** (the longest Microsoft allows) > **Add**; copy the **Value** at once (it is shown only once; not the
     "Secret ID"). **Put a reminder in your calendar a month before it expires**: a new secret is made the same way,
     put into Coolify, and the old one deleted. An expired secret stops Microsoft sign-in.
  4. **Token configuration** > **Add optional claim** > Token type **ID** > tick **email** and **xms_edov** > **Add**;
     when asked, tick **Turn on the Microsoft Graph email permission** > Add. Without `xms_edov` nobody's Microsoft email
     counts as verified: they can still link from Account > Security, but not sign up or be linked at the first sign-in.
  5. **API permissions**: keep **Microsoft Graph > User.Read** (delegated, already there) and check that `openid`,
     `email` and `profile` are listed (add them under Microsoft Graph > Delegated permissions if not). No admin consent
     is needed for these.
  6. **Branding & properties**: Home page `https://axemtra.com`, Terms of service `https://axemtra.com/terms/`, Privacy
     statement `https://axemtra.com/privacy/`, the logo. Optional but recommended: **Publisher verification** (needs a
     Microsoft AI Cloud Partner Program (MPN) ID of the company); without it Microsoft shows "unverified" on the
     consent screen, and some organisations block unverified apps.
  7. Into Coolify (Locked): `MICROSOFT_OIDC_CLIENT_ID`, `MICROSOFT_OIDC_CLIENT_SECRET`, and `MICROSOFT_OIDC_TENANT=common`
     (work, school and personal accounts) > redeploy. The **Sign in with Microsoft** button appears.
- [ ] **Test with real accounts** on staging (or the server before the first customer), and tell me what you see:
      a Gmail account and a Google Workspace account, a Microsoft work account and a personal Outlook.com account;
      sign up with each, sign out, sign in again; link and unlink from Account > Security; with two-step verification
      on, the code is still asked. On my machine everything is tested against a stand-in provider, without real keys.
      **The phone app too** (from 0.8.11, ED-105; nothing more to register): on an iPhone, or on Android in a
      development build or the store app (not Expo Go on Android), press **Sign in with Google** (and Microsoft) under
      the sign-in form, sign in in the window that opens, and check that you land on Home; with two-step verification
      the code is asked; closing the window goes back to the form.

### International product (plan decision 37, [INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md))

- [ ] **Switch Hindi, Spanish, French and German on as beta in the operator console after 0.8.1 is deployed:**
      operator console, **Languages**, tick **Offer** for each (leave **Beta** ticked). Customers then see them in the
      language lists as "Deutsch (beta)" and so on. The website needs nothing: its `/hi/`, `/es/`, `/fr/` and `/de/`
      pages are part of the build and say they are machine translations until each language is reviewed.

- [ ] **Native-speaker reviewers** for Hindi, Spanish, French and German (step 2), Arabic (step 3) and Bengali (0.8.12): each reviews the
      machine draft of the app, the e-mails and the website before that language is switched on (a freelancer or a
      partner school or company in that country).
- [ ] **A native Hindi reviewer** (the Hindi draft is released in 0.8.1). What to review, in this order: (1)
      the glossary [translations/glossary-hi.md](translations/glossary-hi.md), especially its "Points for the
      reviewer" (एसेट, जारी करें / वापस लें for check-out / check-in, स्टॉक सत्यापन for stocktake, एडमिन); a change
      there I apply everywhere at once; (2) the main screens in the web app (dashboard, assets, an asset, check-out,
      Settings > Organisation, Plan and billing, the sign-in page) and the phone app, with Hindi switched on as beta in
      the operator console; (3) the e-mails (invitation, password reset, billing) and one invoice PDF in Hindi; (4) ask
      your accountant whether the Hindi GST invoice should also carry the English title. Corrections: send me a list
      (screen, current text, better text), or edit the files directly.
  - **Spanish** (draft released in 0.8.1): a native speaker (ideally one from Spain and one from Latin America,
    or one used to neutral Spanish) reads the [glossary](translations/glossary-es.md) first, especially its
    "Points for the reviewer" (check out = "asignar", stocktake = "inventario", seat = "puesto", "Añadir" vs
    "Agregar", "costo" vs "coste"), then the web app with Spanish switched on as beta, the e-mails and a test invoice
    PDF, and the phone app. Corrections go into the glossary and the files; then untick **Beta**.
- [ ] **German reviewer (0.8.1, the German draft is in):** a native German speaker (Germany, Austria or Switzerland;
      ideally someone who uses business software at work) reviews the German texts before you untick **Beta** for
      German in the operator console (**Languages**). What to review, in this order: (1) the glossary
      [translations/glossary-de.md](translations/glossary-de.md) and its "For the reviewer" points (Asset vs.
      Inventargegenstand, ausgeben/zurücknehmen, Besitzer/Inhaber, Tarif, Gutschrift, Lizenzplatz, Verwahrung, Testlauf);
      (2) the web app in German (switch German on as beta, choose Deutsch on Account > Preferences): dashboard, assets,
      an asset, check-out, stocktakes, Settings, Plan and billing, the sign-in and sign-up pages; (3) the e-mails and
      notifications (`apps/api/src/mail/locales/de.json`, `apps/api/src/notifications/locales/de.json`); (4) the
      invoice PDF texts (`apps/api/src/billing/locales/de.json`; the titles keep "(TAX INVOICE)" because it is an
      Indian GST invoice); (5) the phone app; (6) the account deletion page (a legal draft, still marked as a draft).
      Corrections can be sent as a list of "screen, current text, better text"; I apply them.
- [ ] **Try the phone's right-to-left switch on a real Android and a real iPhone BEFORE switching Arabic on**
      (0.8.2, AUDIT B.106/B.108; it is only covered by tests with a fake `I18nManager`). With a development or
      TestFlight/internal build: switch Arabic on as beta in the operator console, choose العربية on Account >
      Preferences (web), then open the phone app signed in as that person. Check: (1) the app restarts once by itself
      and comes back mirrored (tab bar order, back arrows, lists), and does not restart again; (2) choose English again
      on the web: the app restarts once and is left to right; (3) Home, Scan (the camera frame is NOT mirrored), an
      asset, check-out, a stocktake count, the retry queue, Me; (4) the iOS camera permission text in Arabic (set the
      iPhone's language to Arabic, or the app's own language in iOS Settings). Send screenshots of anything that looks
      wrong.
- [ ] **Currencies accepted of your payment providers** (0.8.2, AUDIT B.112). A provider is now offered only for the
      currencies ticked under **Payment providers > ⋯ > Name and settings... > Currencies accepted** (INR until you
      change it). To sell in USD (or EUR, GBP) through Razorpay: activate **International payments** on the Razorpay
      dashboard (Account & Settings > International payments), then tick USD there. Until then a payer whose prices are
      in USD sees "There is no way to pay in USD online yet". Cashfree and PayU take recurring payments in INR only.
- [x] **Decide: GST on a USD payment from an Indian card** (0.8.2). Decided 2026-12-16 (0.8.3, ED-88 amendment,
      AUDIT B.114): the customer's location comes from evidence, not the typed country; such a payment is refunded in
      full and the customer pays in rupees with GST. See the next three items.
- [ ] **Ask your chartered accountant to confirm the location rule** (0.8.3, AUDIT B.114; the rule in
      [engineering/payments.md](engineering/payments.md) section 6b). What is built: (1) a payment **not in INR** from
      a customer the evidence places in India (a card or UPI issued in India; or, when the payment company does not say
      where the card is from, a billing country or a connection in India) is **refused**: refunded in full, no invoice,
      and the customer is asked to set India and pay in rupees with GST; (2) a payment **in INR with a card issued
      outside India** is an export: the GST is refunded with a credit note (as since 0.8.1); (3) the evidence (billing
      country, the country of the connection, the card's country and the decision) is **kept** with the payment and on
      the invoice for the statutory period, and for a refused payment in our audit log. Ask in particular: is this
      evidence enough to support an export (IGST Act section 2(6)), and how long must the evidence be kept?
- [ ] **Set up the monthly IP-to-country download on the servers** (0.8.3). Without it the country of a payer's
      connection is unknown and only the card decides. On each API server: run
      `node scripts/ops/ip-country-update.mjs /data/dbip-country-lite.csv.gz` once a month (a cron job, for example on
      the 2nd of the month; DB-IP publishes at the start of each month), set `IP_COUNTRY_DB=/data/dbip-country-lite.csv.gz`
      and restart the API (it reads the file when it starts; the log says how many ranges it loaded). No account or
      key is needed. The licence (CC BY 4.0) **requires the attribution** "IP Geolocation by DB-IP" with a link to
      https://db-ip.com: it is in the README; keep it there, and add it to the website's legal pages when they are
      written.
- [ ] **Look at the location mismatches once a month** (0.8.3): operator console, **Sign-ups**, "Location mismatches in
      the last 30 days: N, of which refused: M". Open the organisation's **Payments...** for details (billing country, IP
      country, card country, the decision). Many refusals, or the same customer refused again and again, are worth an
      email to the customer.
- [ ] **A native Arabic reviewer** (0.8.2, the Arabic draft is in; Modern Standard Arabic, ideally someone who uses
      business software in Arabic at work, from the Gulf, the Levant or North Africa). What to review, in this order:
      (1) the glossary [translations/glossary-ar.md](translations/glossary-ar.md) and its "For the reviewer" points
      (أصل for asset, رمز الأصل for asset tag, تسليم / إرجاع for check out / check in, العهدة for custody, الحالة
      المادية for condition, الجرد, مقعد for a licence seat, الخطة, المؤسسة; masculine singular address); a change there
      I apply everywhere at once; (2) the plural forms of the visible counts (dashboard, assets list, stocktake, the
      bell); (3) the web app with Arabic switched on as beta (dashboard, assets, an asset, check-out, Settings >
      Organisation, Account > Preferences, Plan and billing, sign-in, the operator console); (4) the e-mails, the
      notifications and one invoice PDF in Arabic (ask your accountant whether the Arabic GST invoice should also carry
      the English title); (5) the phone app; (6) the website's `/ar/` pages and the legal drafts. Corrections as a list
      of "screen, current text, better text"; then untick **Beta** for Arabic.
- [ ] **Bengali on the deploy day** (released in 0.8.12; ED-106, AUDIT B.149): the website's and the documentation
      site's `/bn/` pages go live with the deploy (with the beta note), but the app's Bengali is off. On the day of the
      deploy: operator console, **Languages**, tick **Offered** for **বাংলা / Bengali** (leave **Beta** ticked), so a
      visitor who signs up from a Bengali page finds Bengali in the app. The phone shows it only after a new store build.
- [ ] **A native Bengali reviewer** (0.8.12; the Bengali draft is in; ideally someone from Kolkata or West Bengal who uses
      business software at work). What to review, in this order: (1) the glossary
      [translations/glossary-bn.md](translations/glossary-bn.md) and its points for the reviewer; a change there I apply
      everywhere at once; (2) the wording choices the machine draft made literally: the webhook "Health" (স্বাস্থ্য), the
      Loaners tab (ধারের অ্যাসেট), "approx." (অপ্র.), the "{count}টি" wording, "Total charged" (মোট নেওয়া হয়েছে), "Original
      for recipient" (প্রাপকের জন্য মূল কপি), read-only (শুধু দেখা); (3) the web app with Bengali switched on as beta
      (dashboard, assets, an asset, check-out, Settings > Organisation, Plan and billing, sign-in); (4) the e-mails, the
      notifications and one invoice PDF in Bengali (ask your accountant whether the Bengali GST invoice should also carry
      the English title); (5) the phone app; (6) the website's `/bn/` pages and the legal drafts. Corrections as a list of
      "screen, current text, better text"; then untick **Beta** for Bengali.
- [ ] **Check the digits on a real phone after the next store build** (0.8.12, ED-106): choose বাংলা on Account >
      Preferences (web), open the phone app signed in as that person, and look at a date, an amount and a count on Home,
      an asset and a stocktake: they must all be 0-9, never ০-৯ (Hermes, the phone's JavaScript engine, may ignore the
      Latin-digit setting; the app converts the output again, a unit test pins it, a real phone has not been tried). Send
      a screenshot of anything that shows Bengali digits.
- [ ] **A Paddle account** (step 4, Merchant of Record for customers outside India). Paddle approves only a live
      public website with prices, terms of service, a privacy policy and a refund policy: open it once the website is
      online. **Paddle is built (unreleased, in 0.8.4; ED-89) without an account**; what to do, step by step, is in
      [payments.md section 11](engineering/payments.md#11-paddle-the-merchant-of-record-outside-india-084-ed-89):
  - [ ] **First the sandbox** (no approval needed, sandbox-vendors.paddle.com, in the company's name): set the
        **default payment link** (Checkout > Checkout settings: the web app's Plan and billing address), create an
        **API key** and a **client-side token** (Developer tools > Authentication), add Paddle in the operator
        console (**Add provider > Paddle**, the token and the key, tax category `saas` or `standard`), create the
        **notification destination** with the webhook URL the console shows and the 13 events listed in payments.md,
        and type its **secret key** into the console (**Change keys...**). Then **Test connection**, Currencies accepted,
        a rule in the availability list, the USD/EUR/GBP prices in **Prices**, **Enable**, and pay once with Paddle's
        test card from an organisation whose billing country is abroad. Send us nothing: keys are typed into the
        console only. Tell us when it is set up: we then run `apps/api/scripts/paddle-live-test.mjs` with the sandbox
        keys in our shell (never in a file) and confirm the points payments.md lists as not verified.
  - [ ] **Then the live account**: Paddle reviews the business and the website (Website approval for the web app's
        domain too), then the same steps with the live token, key and destination as a second provider.
  - [ ] **Confirm** (ED-89's founder questions): the plan-change proration (Paddle prorates with the next renewal),
        the tax category, and the version (0.9.0 as INTERNATIONAL-PLAN says, once the sandbox check passed).
- [ ] **A Stripe account** (for customers outside India, next to Paddle; your decision of 2026-12-18). **Stripe is
      built (released in 0.8.7; ED-99) without an account**; the technical steps are in
      [payments.md section 12](engineering/payments.md#12-stripe-for-customers-outside-india-087-ed-99). With Stripe
      **we** are the seller: our invoice for every payment, and any foreign tax is ours to register and file.
  - [ ] **Which account.** Either **Stripe India** (by invitation only: ask a Stripe contact or apply at
        stripe.com/in and say you sell software subscriptions to customers abroad) or an **entity abroad** (for
        example a US company through Stripe Atlas, about USD 500, with a US bank account; or a UK / EU company). The
        product works with either; an entity abroad is also the only way to Stripe's own Merchant of Record service
        later (Managed Payments is not offered to Indian businesses, ED-99). Decide with your accountant (an entity
        abroad has its own taxes and filings).
  - [ ] **Ask Stripe** (write the answers down for us): (1) is **international (export) card payment** enabled on the
        account, for card-not-present subscriptions; (2) which **presentment currencies** we may charge in (we want
        USD, EUR and GBP first, then the others of the Prices page; never INR through Stripe); (3) **payouts**: in which
        currency they reach the bank, the conversion to INR, the purpose code for export of services and the FIRC or
        e-BRC we get for each payout (the accountant needs them); (4) whether **Stripe Billing** and **Stripe Tax** are
        available on the account; (5) the fees for international cards and for Billing.
  - [ ] **Test mode first** (no approval needed): Developers > API keys: the **publishable key** and a **restricted
        key** (write: Checkout Sessions, Products, Subscriptions, Refunds; read: Invoices, Charges, Account). Add
        Stripe in the operator console (**Add provider > Stripe**), then in the Stripe Dashboard Developers > Webhooks
        > Add endpoint with the URL the console shows and the events payments.md lists, and type its **signing
        secret** into the console (**Change keys...**). **Test connection** (it prepares the Starter and Pro
        products), Currencies accepted, a rule in the availability list (Paddle, Stripe or both for a country), the
        prices in **Prices**, **Enable**; pay once with the test card `4242 4242 4242 4242` from an organisation whose
        billing country is abroad. Tell us when it is set up: we run `apps/api/scripts/stripe-live-test.mjs` with the
        test keys in our shell (never in a file) and check the points payments.md lists as not verified.
  - [ ] **Turn off Stripe's own emails** so customers never get two invoices: Settings > Customer emails (successful
        payments, refunds) and Billing > Subscriptions and emails (finalized invoices, upcoming renewals, failed
        payments). Our invoices and mails are the only ones.
  - [ ] **Stripe Tax: off until the accountant decides.** Stripe Tax only collects where the account has a
        registration (Tax > Registrations). Turn on **Stripe Tax** on the provider only after the accountant decided
        where the company registers (for example the EU's OSS for VAT on digital services to consumers, the UK, US
        states past their thresholds) and who files there. Business customers abroad usually account for the tax
        themselves (reverse charge).
  - [ ] **Questions for your accountant about Stripe** (with the LUT question below): (1) our invoice for a Stripe
        payment from abroad is an **export of services**: zero-rated under a **LUT** with "IGST @ 0% (export of
        services under LUT, without payment of IGST)", place of supply "Outside India", SAC 998314: is that right,
        and is the LUT filed for this financial year (if not, set `BILLING_EXPORT_UNDER_LUT=false`: the invoices then
        show IGST taken out of the price, for a refund claim); (2) the invoice is in the payment's currency: does the
        GST return need the **INR value** at the CBIC exchange rate on each invoice (we can add it); (3) the FIRC /
        e-BRC for Stripe's payouts and how they match our invoices; (4) Stripe Tax: where, if anywhere, we must
        register and file abroad, and whether Stripe's tax amount on our invoice is worded correctly; (5) if an
        entity abroad is used, which company issues the invoices (then the supplier details and the GST wording
        change).
  - [ ] **Then live**: the same steps with the live keys as a second provider.
- [ ] **The lawyer:** privacy policy and terms for every market (GDPR, UK GDPR, India's DPDP Act), the data processing
      agreement for business customers, the cookie notice (step 5). Start from
      [docs/legal/lawyer-brief.md](legal/lawyer-brief.md) (its section 3 lists every document, section 7 the questions;
      SCC and UK IDTA notes for EU/UK customers included).
- [ ] **The website follows the console's Prices page** (0.8.1): the pricing page and the home page's plans show the
      prices you set in the operator console (**Prices**) within 5 minutes, in the visitor's currency, with no
      website release; the rupee prices in `apps/site/site.config.ts` (`PRICES_INR`) are only shown when the API
      cannot be reached, so keep them close to the console's INR prices. When the website goes online, set `SITE_URL`
      on the API to the website's address (for example `https://axemtra.com,https://www.axemtra.com`) and build
      the website with `NEXT_PUBLIC_SITE_API_URL` if the API is not at the app's address.
- [ ] **Prices in other currencies** (USD, EUR, GBP at least) for Starter and Pro, monthly and yearly (0.8.0, ED-88:
      you set them yourself in the operator console, **Prices**, with your authenticator code; nothing is set yet, and
      until a currency has prices its customers pay in INR). My proposal, before tax (reasons and sources in AUDIT
      B.99): is it right, or what do you want instead?

      | Plan and period | INR today | USD | EUR | GBP |
      | --- | --- | --- | --- | --- |
      | Starter, monthly | 3,499 | 39 | 39 | 33 |
      | Starter, yearly | 34,990 | 390 | 390 | 330 |
      | Pro, monthly | 10,999 | 119 | 119 | 99 |
      | Pro, yearly | 1,09,990 | 1,190 | 1,190 | 990 |

- [ ] **Decide (0.8.0, ED-88):** (1) a customer whose currency has no price at all pays in **INR** (as before 0.8.0).
      Keep that, or show "Not available in your currency" instead? I recommend keeping it until USD, EUR and GBP have
      prices. (2) **Logos** of the payment companies at checkout: names only for now; do you want the logos (I check
      each company's brand rules first)? (3) **After a price increase** existing customers approve their first renewal
      at the new price once (their saved card or UPI AutoPay covers at most the amount it was set up for). Accept that,
      or should new saved payment methods be set up with a higher maximum (for example 1.5 times the price) so a
      modest increase is charged automatically? (4) Which payment company to list **first** per country in **Payment
      providers** (it is preselected; customers can pick the others you enable).

### Payments of 0.7.0 (ED-85, plan decision 36)

- [ ] **Company details for the GST invoices**: the legal name, the registered address, the **GSTIN** and the **state**
      (it decides CGST + SGST or IGST). The details are known (2026-12-29). Still to do by you, before live mode: enter
      them in the operator console, **Settings > General > Company details on invoices**: the legal name (Altis Infonet
      Private Limited), the registered address, GSTIN `19AALCA7351C1ZO`, state West Bengal (19) and CIN
      `U72300WB2013PTC194891`. (The server variables `BILLING_SUPPLIER_*` do the same.)
- [ ] **Ask your accountant**: the SAC (we use **998314**) and 18 % GST; whether to file a **Letter of Undertaking**
      for customers abroad (exports without IGST); whether the PDF needs a digital signature; the invoice number
      prefix (`AT/2627/00001`).
- [ ] **Razorpay**: ask Razorpay to activate **recurring payments** (card e-mandate and UPI AutoPay) on the account;
      then in the operator console **Payment providers > Add provider** with the test keys (and later the live keys),
      set the webhook URL it shows on the Razorpay dashboard, **Test connection**, **Enable** (razorpay.md section 2).
- [ ] **Try a refund in test mode** (0.7.2): in the operator console, **Organisations > ⋯ > Payments... > Refund...**
      on a test payment (once partly, then the rest), with a reason and your authenticator code; check the provider's
      dashboard shows the refund and the customer's mail and Plan and billing show the credit note (CN/...). A refund
      does not cancel the plan: decide case by case whether to cancel it too (Plan...). Check the provider's
      dashboard sends **refund** events to the webhook URL (Razorpay: refund.processed / refund.failed; Cashfree:
      Subscriptions refund status), so a refund's state follows the provider.
- [ ] **Cancel the 0.6.x test subscriptions** on the Razorpay test dashboard (Subscriptions; they are no longer used).
- [ ] **Cashfree** (built, unreleased 0.7.1): open a Cashfree Payments merchant account in the company's name, finish
      its KYC and ask Cashfree to activate **Subscriptions** (card standing instructions and **UPI AutoPay**), sandbox
      first. Then generate the **sandbox** app id and secret key (Payment Gateway > Developers > API Keys) and type them
      into the operator console only (**Payment providers > Add provider > Cashfree**, Account Test), set the webhook
      URL it shows on the Cashfree dashboard (Developers > Webhooks > Subscriptions, version 2025-01-01), Test
      connection, and run the live check once ([payments.md section 9](engineering/payments.md#9-cashfree-071)).
      Keys never in a chat or an email. Decide whether Cashfree should take any checkouts (a routing rule) or stay a
      standby (0.7.2: paid sign-ups now ask for the mobile number Cashfree needs, so sign-ups may be routed to it).
- [ ] **PayU** (built, unreleased 0.7.1): open a PayU business account in the company's name, complete its KYC and
      ask PayU to switch on **recurring payments / standing instructions (cards and UPI AutoPay)** and the **pre-debit
      notification API**. Take the **test** merchant key and salt from the dashboard (Test mode > Developer > API
      keys) and enter them **only in the operator console** (Payment providers > Add provider > PayU, mode Test),
      never in a chat or an email; set the webhook URL it shows under Developer > Webhooks (payment success and
      failure) and ask PayU support to send the card and UPI mandate notifications there too; Test connection, pay
      once on the test page (payments.md section 10). Optional: run the live check with your test keys
      (`apps/api/scripts/payu-live-test.mjs`, the keys in a file outside the repository). Decide whether PayU or
      Razorpay takes India (routing rules).
- [ ] **Stripe** (phase 2): open an account in the company's name if you want it, with its KYC and
      **recurring payments / e-mandates** switched on; the keys are added in the console later, never sent in a chat or
      an email.
- [ ] Answer ED-85's questions 1-8 (built as recommended meanwhile).

## 5. Later (M5-M6, the Cloud launch)

- [ ] **Which features are in which plan** (Free 250 / Starter 500 / Pro 2,500 / Enterprise): the proposal is ready
      (2026-12-17): [PLAN-FEATURES-PROPOSAL.md](PLAN-FEATURES-PROPOSAL.md), 13 questions each with a recommendation; a
      "yes to all" is a valid answer.
- [ ] **Launch go / no-go**: [engineering/launch-checklist.md](engineering/launch-checklist.md) lists everything that
      must be done or accepted in writing before public sign-up is turned on; you sign it at the end.
- [ ] **Plan limits** (ED-81, unreleased 0.6.6, built as recommended): files Free 1 GB / Starter 10 GB / Pro 50 GB /
      Enterprise by agreement; the audit log kept 1 / 12 / 36 months, shortened only after 30 days' notice; import and
      export quotas; automatic refunds of paid but unfinished sign-ups. Confirm or change (a "yes" is enough). Before
      0.6.6 reaches the Cloud, give each design partner its plan in the operator console, or the ones still on Free get
      the 30-day notice that their audit log will keep 1 month.
- [ ] **Pricing**: the provisional prices (decision 34) are checked with the beta partners before the public launch
      (F-23); a change is a new Razorpay plan.
- [ ] **npm organisation** `axemtra` (free for public packages; ED-76): create it on npmjs.com **now**, with a company
      email and two-factor sign-in, so nobody else takes the name. The developer library is published there at launch as
      `@axemtra/api-client`; a published name cannot be changed.
- [ ] **Docs-site hosting**, at launch (ED-76).
- [ ] **Turn on public sign-up** at launch (it stays off in production until you say so).
- [ ] **SSO vendor** (WorkOS or another) for SAML / SCIM: needed only for **v1.1** (SAML moved there, founder decision 2026-12-22; F-18).
- [ ] **SOC 2**: a compliance platform and an auditor, from the start of M5 (F-20).
- [ ] **Penetration test**: choose a vendor and book a slot at the start of M5; queues are often 4-8 weeks (F-21).
- [ ] **Marketing site and docs site**: domain and hosting; a legal check of any comparison page (F-25).
- [ ] **Public website (built 2026-12-11, `apps/site`; look at it with `pnpm --filter @assettracker/site dev`, then
      http://localhost:3005)**. To finish it I need:
  - [x] **The product name and the domain** (F-25): Axemtra, axemtra.com (decided 2026-12-18, in the site since 0.8.7).
  - [ ] **The company name and registered address** for the footer, the contact page and the legal pages
        (`companyName`, `contactAddress`).
  - [ ] **The logo** (F-15): the site uses a simple placeholder mark and a placeholder social preview image (`og.png`).
  - [x] **The Privacy policy and the Terms of service** (F-11, F-31): **published 2026-12-29** as final texts (the
        "DRAFT FOR THE LAWYER" banners are gone), written by the engineering side from Indian law (DPDP Act 2023 and
        Rules 2025), the GDPR and the product facts; refunds: 14 days on the first payment; English binding. Left:
        a lawyer's review before the paid launch (recommended) and the DPA document. The Grievance Officer is named
        (Neil Basu, Co-Founder; founder 2026-12-29).
  - [ ] Check the wording of the home, features, pricing and security pages (a "yes" or your changes is enough).
- [ ] **Documentation site (built 2026-12-16, `apps/docs`, ADR 0013; look at it with `pnpm --filter
      @assettracker/docs build` then `pnpm --filter @assettracker/docs serve`, http://localhost:3006)**. To publish it:
  - [ ] **Its address is `docs.axemtra.com`** (F-03, F-25; the docs build uses it by default). **Add the DNS record**
        (a `CNAME` or `A` record for `docs` pointing at the server or CDN that serves it, like the website) and I set
        `NEXT_PUBLIC_DOCS_URL` (the docs' own address), `NEXT_PUBLIC_SITE_DOCS_URL` (the website then says "Docs" and
        forwards its `/help/` pages), `NEXT_PUBLIC_DOCS_URL` of the web app and `CLOUD_DOCS_URL` of the phone app.
  - [ ] **Say yes (or no) to leaving the operator console out** of the public API reference and Postman collection
        (37 operations of our own staff's console; everything customers can call is published).
  - [ ] Read the customer changelog (`/changelog/`, `docs/guides/changelog.md`): it is written in plain words for
        customers from 0.5.1 on; tell me what to drop or reword.
- [ ] **Acceptance session** at the end of each milestone: half a day to a day with real data (F-26).

## 6. Postponed (only if the Self-hosted edition is built)

- Licence-signing keys and their safe storage (F-12), a private image registry (F-13), a clean Linux machine for
  install tests (F-14). Nothing to do now.

## Money in one place

| What | Cost | When |
|---|---|---|
| Apple Developer Program | $99 per year | Done (exists) |
| Google Play Console | $25 once | Done (exists) |
| Expo | Free (paid plans only for signed over-the-air updates, decided at M6) | Now |
| npm organisation `axemtra` (public packages) | Free | Now (reserves the name); used at launch |
| Domain and business email | Domain and mail provider prices | Before the store accounts |
| Lawyer | Their fee | Start during M3 |
| Cloud (beta) | about $110-120 a month: the 8 vCPU / 16 GB server (about $96) plus R2, e-mail and the domain (database on the server, decided 2026-12-18) | Before the Cloud beta (M4) |
| Email sending, monitoring, insurance | Usage-based / quotes | Before the Cloud beta (M4) |
| Penetration test, SOC 2 auditor, SSO vendor | Quotes | M5-M6 |
