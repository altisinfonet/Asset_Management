# Version history

What changed, release by release. Newest first. Format follows [Keep a Changelog](https://keepachangelog.com/):
each release lists **Added**, **Changed**, **Fixed** and **Security**. For what each feature does see
[FEATURES.md](FEATURES.md); for how it was verified see [AUDIT.md](AUDIT.md); for the API see [API.md](API.md).

**Current version: 0.8.13** (the final Privacy policy and Terms of service; the company CIN on the website and invoices; Slack and Microsoft Teams alerts; the receiver's confirmation; the sales demo organisation with a reset button; the two-week rule for new packages). Tag `v0.8.13`; see the entry below for the commit.

## Versioning scheme

`0.<milestone>.<release>`, while the product is pre-1.0 (no external users yet; the first real users arrive with the
M4 Cloud beta, plan decision 29).

| Part          | Meaning                                                                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`           | Major: stays 0 until the first stable release (planned after M6). The API itself is versioned separately (`/v1`).                                                                     |
| `<milestone>` | The delivery milestone from the backlog: `1` = M1 ... `6` = M6.                                                                                                                       |
| `<release>`   | Counts releases inside the milestone: one number per merged wave or per batch of fixes. M1 shipped as a single release, `0.1.0`. M2 started at `.1` (wave 1), so `0.2.0` is not used. |

Examples: `0.1.0` = M1; `0.2.1` = M2 wave 1; `0.2.2` = M2 wave 2; `0.2.3` = fixes after the founder review. Planned: `0.2.4` =
M2 wave 3 (import, loaners, location scoping), `0.3.x` = M3 mobile app, `0.4.x` = M4 Cloud beta (first real users; plan decision 29, Cloud first since 2026-12-02; the self-hosted edition
is postponed and gets its own version line when it is built), `0.5.x` = M5, `0.6.x` = M6 Cloud launch (0.6.1 = plans and self-service sign-up).
A release is a merge to `main` that passed the verification in [`engineering/contributing.md`](engineering/contributing.md);
its entry here names that commit, and the commit is tagged `v<version>` (annotated tag).

### Where the version is defined

Since 2026-11-24 the version is set in every workspace `package.json` (root, `apps/api`, `apps/web` and the three packages),
all kept equal; **`apps/api/package.json` is the source of truth**. `GET /v1/version` returns `config.APP_VERSION` when that
environment variable is set and otherwise the `version` of `apps/api/package.json`, plus the commit from `GIT_SHA`. The OpenAPI
contract has its own version, `info.version` in `engineering/tools/gen.mjs` (`1.0.0-m2`), which tracks the API contract, not
releases.

Since 0.3.1 the mobile app joins the rule (ED-44): `apps/mobile/package.json` and `expo.version` in `apps/mobile/app.json`
carry the same version, so seven `package.json` files and one `app.json`. The store build numbers (iOS `buildNumber`,
Android `versionCode`) are separate and arrive with the EAS builds (M3-MOB-02).

**Releasing a version:** bump all `package.json` versions (and `apps/mobile/app.json`) together, add the entry below, merge to `main`, then tag that
commit (`git tag -a v0.2.4 -m "0.2.4: …"`) and push the tag.

**Tags:** `v0.1.0` (`6634c54`), `v0.2.1` (`916b15c`) and `v0.2.2` (`2f7c467`) were added afterwards on their release merges;
their `package.json` files still say `0.0.0` because versions were only introduced with 0.2.3. `v0.2.3` points at the commit
that set the versions (the release content itself is `2d9a14b` plus that commit).

---

## Unreleased (in 0.8.14)

### Fixed

- **Smaller pages** (AUDIT B.165): the web app, the website and the documentation site send text files as Brotli or
  gzip.
- **CI** (B.165, ED-113): the website's browser tests are a required job on every pull request and push, and publishing
  waits for them; a push to `main` of the public repository also runs the long suites (images are still published only
  on a tag or by hand).
- `/v1/version` names the service `axemtra-api`; the Fastify 6 deprecation warning is gone; four package manager pins
  that were no longer needed are removed (B.165).
- **Public material without internals** (AUDIT B.161, deep audit 2026-12-30): the public API description
  (`GET /v1/openapi.json`, the documentation site's copy and the Postman collection), the guides and the developer pages
  no longer carry decision or requirement ids, notes about who decided, operator console details, server setting names,
  internal cookie names or "unreleased" wording. Staff sign-in schemes and, on the documentation site, the schemas only
  the operator console uses are left out. The website's help pages now drop repository-only blocks. Tests fail on any
  of these patterns.
- Data export files of a suspended or cancelled organisation are now deleted when they expire, like everyone else's
  (`export.sweep`, `data_export.sweep`) (B.162).
- One account or person that cannot be erased, or one organisation whose purge notice or purge fails, no longer stops
  the others in the same run; it is logged and tried again (B.162).
- A cancelled organisation is kept at least 30 days: the operator's "Days until deletion" is 30 to 365,
  `ORGANISATION_CANCEL_RETENTION_DAYS` must be 30 or more (a smaller value now stops the start), and the purge waits
  30 days even for an earlier stored day (B.162).
- **Renewals never lost** (AUDIT B.159): a renewal that failed with an error is tried again an hour later, and one
  whose claim was lost when the process stopped is due again at the next hourly run (before, `next_charge_at` stayed
  empty: no charge, then the grace and Free). A debit already asked for whose answer was not recorded is never asked
  twice; it is polled as pending.
- **Cancelled and suspended organisations are no longer charged** (AUDIT B.159, ED-111): Cancel organisation cancels
  the card subscription at the period end (as the customer's Cancel does; Undo cancel does not restart it); the
  renewal job skips organisations that are not active; the purge ends a live subscription at its provider first and
  `tenant:purge` refuses one whose subscription is still live.
- **Automatic refunds never lost** (AUDIT B.159): a refund the engine owes (a payment after an expired checkout or
  after Cancel, the GST of an export, a payment refused for the customer's location, a paid but unfinished sign-up) is
  recorded in the same transaction as the payment (migration 1120, refund status `owed`) and sent after the commit, or
  by the hourly renewals job when the process stopped in between. An unfinished sign-up whose sweep stopped half way is
  finished by the next run, and its refund is a refund row like any other (a provider's "refund failed" finds it).
- **Price increase notices** (AUDIT B.159): each subscription's notice of a price increase is recorded (migration
  1121); a notice that failed to send is sent again by the hourly job, every subscription is told (no limit), and the
  higher price applies only to renewals starting 30 days or more after that subscription's own notice was mailed.
- **Invoice e-mails** (AUDIT B.159): an invoice or credit note whose e-mail failed is sent again by the hourly job
  (for 7 days); before, only one whose PDF had failed was.
- **Payment records kept 8 years** (AUDIT B.163, ED-112, founder 2026-12-30): when a cancelled organisation is
  deleted, its subscriptions, payments, refunds and webhook event ids are now kept with the invoices and credit notes,
  without the payer's name, e-mail and phone (migration 1140); they can never be charged again, and a debit reported
  after the deletion is refunded. The daily retention job deletes payments, refunds, invoices and credit notes (with
  their PDFs) together 8 whole financial years after the year of the payment's last record, as the Privacy policy
  says; before, invoices were never deleted and the payment rows went with the organisation.

- **www. of the website** (deep audit 2026-12-30): `www.<domain>` gets its own certificate and a permanent redirect
  to `https://<domain>` (Traefik labels `at-www` in the Coolify compose files); before, it answered `503` with the
  proxy's default certificate. Needs a DNS record for `www` ([deploy-coolify.md](engineering/runbooks/deploy-coolify.md)
  section 7).
- **Phone: Sign out asks before deleting unsent actions** (AUDIT B.164): while actions are not yet sent (waiting or
  failed), **Sign out** on Me and on "This workspace is not active" says how many and offers **Cancel** or **Sign out
  anyway**; before, they were deleted without a word. All seven languages.
- **Phone: the Privacy policy link works** (AUDIT B.164): Me > Privacy policy opens `https://axemtra.com/privacy/`
  (`expo.extra.links.privacy`) instead of saying "Not published yet", which the app stores reject.
- **Website and web app items** (AUDIT B.166, deep audit 2026-12-30): the Privacy policy says Cloudflare gives file and
  backup storage and DNS only, not a network in front of the websites (7 languages, dated 2026-12-30); a Bengali
  operator message writes "21" in Latin digits, and the translation check now refuses Bengali digits; the design
  gallery (`/ui`) is no longer in the production web export; toasts sit above an open drawer's footer, so they no
  longer cover its buttons.

### Changed

- **Phone app linked to Expo** (F-08): `apps/mobile/app.json` names the owner `altisinfonets-team`, the slug
  `axemtra` (was `assettracker`, never built) and the EAS project id; the new `apps/mobile/eas.json` has the
  `preview` and `production` builds ([store-readiness.md](engineering/store-readiness.md)); the
  `eas-build-post-install` script builds the app's workspace packages on Expo's server, and `babel-preset-expo`
  (already installed through Expo) is declared by the app itself, so a clean server finds it. Push notifications
  can get a token in a real build now. Expo Go is not affected.

### Security

- **Reporting a weakness** (AUDIT B.166): the website's Security page has a "Report a security issue" section
  (`support@axemtra.com`) and serves `/.well-known/security.txt` (RFC 9116).
- **Local files kept out of git:** the founder's local notes (`docs/at_stuff.txt`, `docs/issues.txt`, `docs/reports/` and three planning
  files) are in `.gitignore`, so they cannot be committed by accident (deep audit, 2026-12-30).
- **Forms accepted only where a payment provider posts them (AUDIT B.160):** every other route answers `415` to a form,
  `multipart` or `text/plain`, so another site cannot sign a visitor in to its own account.
- **Account-deletion links:** wrong tokens are limited per address and recorded, like other mailed links.
- **Request log:** the CSRF token and the payment providers' signature headers are redacted.
- **Expo's developer tools brought up to date (AUDIT B.167):** ws 8.23.4 and 7.5.16, js-yaml 4.3.3 and 3.15.3,
  ua-parser-js 0.7.42 and css-what 8.1.0, pinned in `pnpm-workspace.yaml`, so the production audit has no high finding
  again. ws is a founder exception to the two-week rule (until 2027-01-01). The minimatch fix (moderate only) waits
  until 2027-01-08, when its new dependencies are two weeks old.

## 0.8.13 - 2026-12-29 - Final Privacy policy and Terms, the company CIN, Slack and Teams alerts, the receiver's confirmation, the sales demo

- **Build pipeline:** quick checks on every push; the long test jobs and the images on release tags or by hand, or
  locally with `scripts/ci/local-full.sh` ([ci.md](engineering/ci.md) section 10).

### Added

- **The company's CIN** (India's Companies Act, section 12). The website shows it in the footer and on the contact page
  (`companyCin` in `apps/site/site.config.ts`, build variable `NEXT_PUBLIC_SITE_COMPANY_CIN`, Compose `COMPANY_CIN`;
  empty keeps the default). GST invoices and credit notes issued from now on print it after the GSTIN once it is set:
  the operator console's **Settings > General > Company details on invoices** (new **CIN** field, optional) or
  `BILLING_SUPPLIER_CIN`. Documents already issued are unchanged; no migration.
- **Sales demo organisation with a reset button** (founder 2026-12-24; design
  [2026-12-24-sales-demo-organisation-design.md](superpowers/specs/2026-12-24-sales-demo-organisation-design.md);
  ED-110, AUDIT B.153; migration 1100; [guide 32](guides/32-sales-demo-organisation.md), runbook
  [sales-demo.md](engineering/runbooks/sales-demo.md)). `demo:sales-tenant` creates **Axemtra Sales Demo** (Pro, one
  Owner login, 210 assets of made-up data); the operator console shows a **Demo** badge and **Reset demo data**
  (`POST` and `GET /v1/operator/organisations/{id}/demo-reset`; the scheduler's job `sales_demo.reset` does the work).
  In the demo, payments and irreversible actions are refused and mail goes only to the Owner. The App Review reset now
  shares its wipe code and behaves as before. Seven languages (machine drafts).
- **Receiver's confirmation** (V1.1-6, founder 2026-12-23; design
  [2026-12-23-receiver-confirmation-design.md](superpowers/specs/2026-12-23-receiver-confirmation-design.md); ED-109,
  AUDIT B.152; migration 1080; [guide 31](guides/31-receivers-confirmation.md)). Settings > Organisation has **Ask the
  receiver to confirm** (Off, For these categories, Always). Check-out and transfer to a person have the tick box, scan
  mode and the loaner desk follow the setting; CSV import, API clients and older phone apps that do not send the flag are
  not asked. The receiver confirms from an e-mailed one-time link (14 days, no login) or on the staff member's screen
  (web and phone, with a typed name). The asset page shows the state (send the link again, confirm on this screen, mark
  as sorted), history has three new events, the asset list and saved views a **Confirmation** filter, and "This isn't
  right" notifies who checked it out and the Administrators; the words of a report stay after a later confirmation.
  Six API operations. Seven languages (the new texts in six
  are machine drafts). All plans.
- **Slack and Microsoft Teams alerts** (V1.1-3, founder 2026-12-23; design
  [2026-12-23-slack-teams-alerts-design.md](superpowers/specs/2026-12-23-slack-teams-alerts-design.md); ED-108, AUDIT
  B.151; migrations 1060, 1061; [guide 30](guides/30-slack-and-teams-alerts.md)). Settings > Notification rules has a
  **Channels** section (`notification:manage`): add up to 20 channels with the link from Slack's incoming webhook or a
  Teams Workflows webhook, choose the alerts, **Send a test**, pause, resume, delete. Overdue loans (once per loan),
  blocked files and paused webhooks are posted at once; low stock, expiring licences and ending warranties in one
  morning summary. No message holds a person's name, a file name or an asset name. A channel that keeps failing pauses
  itself and the Administrators are told. A manual pause drops what waits for the summary; a loan whose post failed or
  was cancelled is posted again at the next daily check; a long "too many requests" does not use up a post's attempts.
  A support session cannot use the channels or the notification rules. Seven languages. Paid plans (`chat_alerts`). Nine API operations; new
  settings `CHANNEL_MAX_ATTEMPTS` (6) and `CHANNEL_PAUSE_AFTER_FAILURES` (10). The message texts in six languages are
  machine drafts; real Slack and Teams channels have not been tried (FOUNDER-TODO).

### Security

- **node-forge 1.5.0** for Expo's developer tool (two high advisories; never in the app, the web or the server), a
  founder exception to the two-week rule (AUDIT B.157).
- **New packages must be two weeks old, now checked by pnpm** on every install (`minimumReleaseAge`, 14 days;
  Dependabot waits 14 days too; AUDIT B.158).
- The pages opened from mailed links (invitation, password reset, sign-up check, account deletion) no longer
  send their address to the API, and the API's request log never keeps the query of a `Referer` (AUDIT B.156).
- `GET /v1/openapi.json` no longer lists the operator console's operations, as the documentation site already did
  (AUDIT B.155).
- The confirmation link is stored only as a hash, works once, opening it answers nothing, failed lookups are throttled and
  logged, and the token is kept out of API logs (AUDIT B.152).
- A channel's link is stored encrypted, never returned and never written to a log, the audit log or a job; posts go
  through the SSRF guard with no redirects; names are escaped so they cannot mention a Slack channel or pose as a
  link (AUDIT B.151).

### Changed

- **The Privacy policy and the Terms of service are published as final texts** (F-11, 2026-12-29): written from
  India's DPDP Act 2023 and Rules 2025, the GDPR and the product facts; the Terms add the refund policy (a full refund
  within 14 days of the first payment of a new subscription, plus the automatic refunds), the Privacy policy names
  Brevo, the Grievance Officer (Neil Basu, Co-Founder) and the DB-IP attribution, and both show the CIN. English is
  binding: the six translations (drafts) carry a note saying so. The "DRAFT FOR THE LAWYER" banners and the delete
  account page's draft notice (website and web app) are removed. `LEGAL_TERMS_VERSION` defaults to `2026-12-29`.
- **The Security page's "Hosting and backups" card** says what runs today: the service runs in India and the
  database is backed up continuously, encrypted, to a separate storage service; the "Being prepared" badge is gone
  and the page no longer speaks of a launch to come (the planned penetration test is no longer announced); the session limits are said to be the web's (the phone app
  stays signed in longer), and an organisation that leaves has its data deleted 30 days later, as the Privacy policy
  says. All seven languages.
- **The website without "public launch" promises:** the pricing notes say prices may change, with a higher price
  for an existing subscription only after 30 days' notice (as the Terms say), instead of "provisional until the
  public launch"; the phone app is "coming soon" to the App Store and Google Play. All seven languages. In the six
  translations only the changed sentence is new; the other sentences of those notes keep their earlier wording.
- **"Delete your account" is linked from the Privacy policy, no longer from the website footer** (founder
  2026-12-29): the Privacy policy's "Your rights" links to the page, in all seven languages. The page itself, its
  address and the link under the sign-in form are unchanged.
- **A better Reset demo data window:** the Organisations list reloads when a reset is done, a double press sends one
  request, a reset already running (started in another tab) is followed to its end, the window stops asking and says
  so when the status cannot be read, and **Close** gets the keyboard focus at the end.
- **The Demo badge sits next to the name** (founder 2026-12-24): in the operator console's Organisations list the
  sales demo's **Demo** badge follows the organisation's name on the same line, no longer under the slug.
- **The website lists what is built** (founder 2026-12-23): the features page has **Phone app** and **Notifications and alerts**
  areas, and the pricing page lists Slack and Microsoft Teams alerts on Starter, Pro and Enterprise. Seven languages (machine drafts).
- **The asset page reads calmer** (founder 2026-12-23; design
  [2026-12-23-asset-page-layout-design.md](superpowers/specs/2026-12-23-asset-page-layout-design.md)). The header keeps
  the custody actions, **Edit**, **Print labels** and, for a lost asset, **Mark as found**; Copy tag, Clone, Mark as lost
  or stolen, Dispose and Archive moved into a **More** menu (each with its permission rule as before; Restore of an
  archived asset stays a button). The overview is two columns of cards from the `lg` width (Details, Purchase, the
  category's fields; Where and who, Book value, Licences), one column on a phone with Where and who first. Empty fields
  are no longer listed with "-"; an empty section says so in one line with **Add them** for people who may edit. The
  status and the serial are shown once, in the header; the holder moved into Where and who. Seven languages. The
  list's quick view is unchanged. No API change.
- **The person, licence and stock item pages look like the asset page** (founder 2026-12-23; design
  [2026-12-23-detail-pages-layout-design.md](superpowers/specs/2026-12-23-detail-pages-layout-design.md), round 1).
  Shared parts in `apps/web/src/components/detail/` (`DetailCard`, `DetailList`, `MoreMenu`, `DetailColumns`), the
  asset page moved onto them unchanged. Person: **Edit** visible, Archive and Erase under More. Licence: **Assign
  seat**, **Edit** and **Archive** (a menu of one is a button); the seats card with the count and warning, the details
  beside it. Stock item: **Check out** (accessory) or **Receive** and **Use** (consumable) and **Edit**; Adjust count and
  Archive under More; the Details tab became a side card (an old `?tab=details` link opens the first tab). Round 2
  (loaner pool, model, webhook) follows.
- **The loaner pool, asset model and webhook pages read the same way** (founder 2026-12-23; design
  [2026-12-23-detail-pages-round-2-design.md](superpowers/specs/2026-12-23-detail-pages-round-2-design.md); web only, no
  data or API change). Loaner pool: Archive is red; an empty borrower or due date prints nothing. Model: a **Units** card
  with the low-stock warning beside a **Minimum in stock** card (**Edit**, or **Set one** when there is none) and a
  **Details** card that leaves out empty values. Webhook: Rotate secret and Delete moved under **More**; Health and
  Events sit side by side; a delivery without an HTTP code shows an empty cell.

- **The History tab reads like a timeline** (founder 2026-12-23; design
  [2026-12-23-history-tab-design.md](superpowers/specs/2026-12-23-history-tab-design.md); asset and person pages; web
  only, no data or API change: the API already orders by when an event happened). Events sit under day headings (Today,
  Yesterday, then the date), one sentence each with its details after "·", who did it and the time on the right (under
  it on a phone), full width. The sentence is written from the event's data in the reader's language instead of the
  API's English summary. A label template shows by its name (to roles that may print labels), not its key. The top
  bar's scan field and the page header's buttons are hardened against overflow (they may shrink and wrap); the
  overflow reported at about 1400 px was not reproduced. Seven languages
  (the six translations are drafts).

### Fixed

- **The nightly Performance check** (AUDIT B.150) had failed every night but two since 2026-12-15, and its log is
  readable only when signed in. `scripts/ci/perf-check.mjs` now also writes each missed budget, or each required
  endpoint that could not run, as a GitHub error annotation (readable without signing in), and in `perf.yml` the
  setup, build and in-process budget steps run even when **Measure budgets** failed (before, the import step then ran
  without pnpm and ended with exit code 127). The cause of the missed budget is read from the next nightly's notes.
- A web test (`organisation-screen.test.tsx`) waits for the time zone's value instead of the field alone; it read an
  empty field on a busy CI machine.
- **Two phone refreshes at the same moment** (`POST /v1/auth/mobile/token`, `refresh_token`) could both be refused:
  the second, a replay, revoked the sign-in before the first had issued its new pair, so the first answered `401
  device-signed-out` too (CI, Postgres 18, 2026-12-23). The spend of the old token, the session check and the new pair
  are now one identity transaction: the second refresh waits for the first, which keeps its answer; the replay still
  ends the sign-in (`refresh-token-reused`). `mobile-token.service.ts`; a repeated race test in `mobile-auth.e2e.test.ts`.

### Docs

- Guide 09 names the **Added to Axemtra** entry of a new asset. No guide picture shows the History tab.
- The guide pictures `05-asset-in-repair` and `05-asset-ready` (guide 05) show the old layout until the next run of
  `docs/guides/tools/shoot.mjs`, whose frame now follows the Where and who card instead of the Due back line.
- The guide pictures `09-model-page` and `09-model-low` (guide 09) show the old model page until the next run of
  `shoot.mjs`, whose frame now takes in the Units and Minimum in stock cards.

---

## 0.8.12 - 2026-12-23 - Bengali as the seventh language, a security fix for the phone app's drawing library

### Added

- **Bengali (বাংলা, `bn`) as the seventh language** (founder 2026-12-22; ED-106, AUDIT B.149): the web app, the e-mails,
  notifications, invoice and credit note texts, the phone app (with its iOS permission texts), the public website
  (`/bn/` pages, legal drafts with their banner, the beta note) and the documentation site's menus, as machine drafts
  with a glossary ([glossary-bn.md](translations/glossary-bn.md)). Beta, and off in the app until the operator ticks
  **Offered** on the operator console's **Languages** page; the website's and the documentation site's Bengali pages go
  live with the deploy. A missing text is shown in English. Help guides stay English.
- **Latin digits (0-9) in every Bengali date and number**, never ০-৯: one helper `intlLocale` (`-u-nu-latn`) in
  `packages/schemas` that every `Intl` call goes through, in the web app, the phone app (which converts the output again,
  because Hermes may ignore the setting), mails, notifications, invoices, exports and the website's prices. Bengali digits
  typed into an amount or number field are read as 0-9 (`toLatinDigits`, web and phone).
- **Regional formats `bn-IN` and `bn-BD`.** English (India) stays the default for India.
- **Invoice and credit note PDFs embed Noto Sans Bengali** 3.011 (Regular and Bold, SIL OFL), with conjuncts, vowel signs
  and reph checked against Chrome (AUDIT B.149). Limits: in names typed by customers, ra-phala after a conjunct and u-kar
  under a stacked conjunct can sit slightly wrong (fontkit); text copied out of the PDF is in glyph order.
- API: migration **1040** (one row, `bn`, not offered, beta). The language enums (`language`, `effective_language`, the
  `code` of the language operations) gain `bn` (additive).

### Changed

- **Paddle's checkout shows English for Bengali** (Paddle has no Bengali).
- The API's mail and notification formatters write dates and numbers through the same `intlLocale` helper; for every other
  language the output is unchanged.

### Fixed

- **A stocktake's items table reads evenly** (founder 2026-12-23): the Result column shows the badges on one line
  (Unexpected, Overdue, Flagged) and the reason ("Checked out to ...") under them, with room above and below, instead of
  wrapping them at random; Found, Missing, Flag, Unflag and Undo are all the same framed button.
- **The phone's plural rule for Hindi** now follows CLDR for a fraction below 1 (0.5 takes the `one` form, as in Bengali);
  it took `other`.
- A dependency warning of 2026-12-22 closed (the Security check failed on it): `domutils` 4.1.2 under the phone app's
  `react-native-svg` (GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr, high). Only react-native-svg's optional CSS entry,
  which the app never imports, loads it; neither phone bundle contains it. Nothing in the app or on the server changes.

### Docs

- **getting-started.md: the phone app** (Expo Go, Metro on port 8081): the `.env` with the PC's address, the three
  commands, the QR code, the tunnel, rebuilding after a change, and the port in the table.
- **The shared test server's checklist** for the founder, step by step with placeholders for the server's own values:
  [coolify-shared-server-checklist.md](engineering/runbooks/coolify-shared-server-checklist.md), linked from
  deploy-coolify.md section 17; the filled-in local copy is git-ignored.
- **Over-the-air fixes decided** (founder 2026-12-23, ED-107): EAS Update, unsigned, on Expo's free plan; built
  with the store builds once the Expo account exists. FEATURES, STATUS and FOUNDER-TODO updated.
- **Runbooks: never Delete the database resource.** Coolify's Delete removes the data volume; a new empty database
  then makes every backup fail (`[051] system-id ... do not match`). backup-failed.md section 1a has the rehearsed fix
  (seen on the shared test server 2026-12-22, fixed there 2026-12-23).
- `docs/engineering/translations.md` had its main sections twice (a faulty edit of 0.8.2 had pasted the first part of the
  file into the middle of a line, and the tail of that line, `$`, was lost): the duplicate is removed.
- New: "Latin digits in Bengali" and the Bengali PDF font in `translations.md`; ED-106; AUDIT B.149; lesson 25 of
  [LEARN.md](LEARN.md) (numbering systems).

---

## 0.8.11 - 2026-12-22 - Sign in with Google and Microsoft in the phone app, PgBouncer 1.26.2, libraries brought up to date

### Added

- **Sign in with Google and Sign in with Microsoft in the phone app** (founder 2026-12-22; ED-105, AUDIT B.148): under the
  password form, a button for each provider the service has switched on. The provider's page opens in the phone's
  secure browser window; the website's callback page hands the answer back to the app; two-step verification and the
  organisation choice follow as after the password. Closing the window goes back to the form. No sign-up and no linking
  on the phone (they stay on the website). Nothing new to register at Google or Microsoft. Six languages.
- API: `POST /v1/auth/mobile/federated/{provider}/start`, `POST /v1/auth/mobile/federated/callback` and
  `POST /v1/auth/mobile/federated/continue` (public; the phone's answers of `POST /v1/auth/mobile/authorize`; a flow
  works once). The app's new dependency `expo-web-browser` 58.1.0 (in Expo Go). No migration.

### Changed

- **Libraries brought up to date** (Dependabot's open pull requests of 2026-12-22), each at the newest version that is at
  least two weeks old; where Dependabot proposed a younger one, the older one is taken and Dependabot proposes the rest again:
  - Server: NestJS 12.5.1 -> 12.6.3, pg-boss 12.38.2 -> 12.41.0 (its job tables get two columns, added by the migrate step
    as before), the OpenTelemetry trace exporter 0.223.2 -> 0.302.0, nodemailer 10.6.0 -> 10.6.4, sharp 0.35.5 -> 0.35.6,
    @napi-rs/canvas 1.1.1 -> 1.2.1, fflate 0.8.3 -> 0.8.4.
  - Web app, website and documentation: Radix UI components, TanStack Query 5.107.1 -> 5.108.7, lucide-react 1.73.0 -> 1.89.0,
    tailwind-merge 3.7.0 -> 3.7.3, marked 18.2.1 -> 18.4.1, the Inter and JetBrains Mono fonts 5.3.0 -> 5.3.1.
  - Tools: MSW 2 -> 3 (the web app's mock API; the mock builds point `msw/browser` at its browser file), jest-dom 7 -> 8,
    vitest 5.1.0 -> 5.1.2, Playwright 1.65.1 -> 1.65.2, @swc/core 1.16.22 -> 1.16.30, typescript-eslint 8.73.0 -> 8.75.0,
    Prettier 3.10.1 -> 3.10.2, Turborepo 2.11.11 -> 2.11.14, eslint-config-prettier 10.1.8 -> 10.2.0, globals 17.14.0 -> 17.15.0,
    and for the phone app's tests @react-native/jest-preset 0.88.1 -> 0.88.2 and @testing-library/react-native 14.1.0 -> 14.1.1.
- **Not taken yet:** the AWS
  SDK and pdfkit (their new dependencies are younger than two weeks), the OpenTelemetry trace SDK 2.12.2, file-type, jsdom,
  barcode-detector, zxing-wasm, and the Expo and React Native releases (younger than two weeks; react-native-svg stays at the
  15.16.0 Expo SDK 58 asks for). Four new pnpm overrides keep dependencies of pg-boss and MSW at releases older than two
  weeks; each says when to remove it.

### Fixed

- **Settings > Support access uses the width of the screen** (web): on a wide screen "What support can and cannot do"
  stands on the right of the status and the form (above them on a narrow screen or a phone); the support sessions and
  the earlier grants use the full width; the table headings sit over their columns (they were centred); the earlier
  grants show who granted under the date, so the Note column has room and the table no longer scrolls sideways.
- **CI: the type checks of the website and the documentation site wait for their own build**, as the web app's already
  did; run at the same time, the build could remove a file the check was reading (the release commit's checks failed
  once on this). Nothing changes in the product.

### Docs

- **Getting started** has the operator console commands (`operator:create`, `operator:reset`, `operator:list`,
  `operator:disable`) for the local stack.
- **Getting started** says how to run the public website (port 3005) and the documentation site (port 3006) on
  your computer, with hot reload or as the build that ships.

### Security

- **PgBouncer 1.26.2** (the connection pooler in front of the database): nine security fixes, one of them in the
  transaction pooling we use. Its image is from 2026-12-17, younger than our two-week rule; the founder made an
  exception on 2026-12-22 (AUDIT B.147). Coolify: redeploy the app resource once it runs (the test server runs no app yet).
- **Five dependency-audit findings closed** (AUDIT B.147): minimatch and glob in the development and build tools (jest,
  Expo's fingerprint, typescript-eslint) are moved to the fixed releases. Three findings in css-what remain: it comes with
  react-native-svg, the fix needs a new major css-select does not support, and the app never reads CSS from outside.

---

## 0.8.10 - 2026-12-22 - A small shared server for testing, safer image uploads, the database image without its known weaknesses

### Added

- **The full product on a small server shared with other projects** (founder 2026-12-21; ED-104, AUDIT B.145): compose files
  that build nothing and need at most 3.9 GiB, with the steps in
  [deploy-coolify.md](engineering/runbooks/deploy-coolify.md) section 17. GitHub now publishes the web, site, docs and
  database images next to the api's.
- `SEARCH_NOINDEX=true` asks search engines not to list a test server (web app, website, documentation). Off by default.

### Fixed

- The virus scanner's daily update needs about 1.1 GB instead of 1.6 GB. On a server without swap it could end the scanner while the
  container still looked healthy; a scanner that has stopped is now restarted.
- **Publishing the images is retried and checked** (AUDIT B.146): the first run that published them could not upload the web
  and site images (CI run 50803342738; the other three arrived). A registry error that can pass is retried up to four
  times with a growing wait, a failure names its likely cause on the job's page, and each tag must answer from the
  registry with the pushed digest before the job is green.

### Security

- **The Coolify set-up no longer uses the network all projects of a server share.** On it another project could use our
  virus scanner and read our metrics without a password, and a service with the same name could receive our requests.
  **Upgrade** (Coolify): set `DATABASE_NETWORK` to the database resource's id (now required) and
  `POSTGRES_HOST=postgres`, and turn "Connect to predefined network" off in both resources.
- **The database image is scanned like the others, and has no fixable serious finding left** (AUDIT B.146): Debian's
  security updates (glibc, Kerberos, zstd, zlib, shadow) from a dated snapshot at least two weeks old, and `gosu` (built
  with an old Go) replaced by Debian's own `setpriv`. Same PostgreSQL (18.7) and pgBackRest (2.60.1): the data and every
  existing backup stay readable. **Upgrade** (Coolify, when told): the database's `DB_IMAGE_TAG`, with a backup first and
  the checks after ([deploy-coolify.md](engineering/runbooks/deploy-coolify.md) section 17, "A new database image").
- Three new dependency warnings of 2026-12-21/22 closed (the nightly audit failed on them): `plist` 5.1.2 for Expo's build
  tooling (GHSA-rwwr-mcmf-whxp, only `expo prebuild` reads property lists), `mysql2` 3.25.0 under prisma (GHSA-f763-mv98-7rv9,
  MySQL is never used), and an expiring exception for `parse5` in the phone app's test tools (GHSA-wp8c-jm64-5g84, until
  2027-02-20). Nothing in the app or on the server changes.

---

## 0.8.9 - 2026-12-21 - Storage in the operator console, the operator's logo and icons everywhere

### Added

- **Storage in the operator console's Settings** (step 2; design approved 2026-12-21, ED-102, AUDIT B.140): the bucket of
  the customers' files, Cloudflare R2 or Amazon S3. Save the account, test it (the server, your browser, and whether the
  files are there), switch it on; back to the server's storage at any time. A new key for the same bucket needs no
  developer. For another bucket a developer copies the files first
  ([move-files.md](engineering/runbooks/move-files.md)); a switch after which files would be missing is refused. The web
  server's security policy follows the storage without a restart. Migration 1020 (expand-only); 404 operations (6 added).

### Fixed

- The browser tab icon the operator sets stays after a reload; before, the product's icon came back (AUDIT B.141).
- On narrow phones the website and the documentation show the name Axemtra next to the logo; it was hidden (AUDIT B.143).

### Changed

- The operator console shows the operator's logo and browser tab icon too, at once after saving (founder 2026-12-21,
  AUDIT B.142).
- The website and the documentation site show the operator's logo and browser tab icon (founder 2026-12-21, ED-103, AUDIT
  B.143). Their servers ask the API once a minute and keep the last answer when it is away. **Upgrade:** the Coolify file
  sets `BRANDING_API_URL` for both; another set-up that runs their images must set it, or they keep the built-in look.
- An iPhone's home screen shows the operator's icon when somebody adds the web app there (founder 2026-12-21, AUDIT B.144).
  **Upgrade:** upload the browser tab icon once more; the version for the home screen is made at the upload.
- **Commands that touch files** (`tenant:purge`, `person:erase`, `tenant:export`, `demo:review-tenant`) use the storage in
  force and are refused when they cannot find out which one it is: run them in the scheduler container.

### Security

- The storage address is built by the server from checked parts, never typed; the secret key is encrypted, never shown and
  goes only to the account it was entered for; an account that cannot be read never falls back to another bucket.

---

## 0.8.8 - 2026-12-21 - Renewals run on the server, Settings in the operator console, its side panel, the name of the developer library

### Fixed

- **Automatic renewals and the refund of unfinished sign-ups now run on a real server** (AUDIT B.139). The scheduler's
  jobs `billing.renewals` and `billing.unfinished-signups` failed every time, because the scheduler had no connection for
  the sign-in tables, where the billing rows are (since 0.7.0). The scheduler now has it (ED-61 amended, founder
  2026-12-21). **Upgrade:** the scheduler needs `IDENTITY_DATABASE_URL` and refuses to start without it; both Compose
  files set it, with the password that is already there.

### Added

- **Settings in the operator console** (step 1; the client's wish, design approved 2026-12-21, ED-101, AUDIT B.137):
  **Email** (your own SMTP account: save, test to your own address, switch on; back to the server's settings at any
  time), **Branding** (logo and browser tab icon, on the sign-in pages, the side panel, e-mails and new invoices and
  credit notes; the name Axemtra always stays next to the logo) and **General** (support address, public sign-up, company details on invoices, Google and Microsoft
  sign-in keys). A change works in every process within about a minute, without a restart; a value that is not set keeps
  coming from the environment. Every change asks the authenticator code and is in the audit log. Migration **1000**; new
  optional variable `SERVICE_SETTINGS_REFRESH_SECONDS` (20). 12 operations added.
- **The web app and the phone app read the support address and the logo from the server** (`GET /v1/public/settings`;
  the phone: the address only), with the built-in ones as the fallback, offline too.

### Security

- SMTP passwords and client secrets set in the console are encrypted with the master key, readable only by the operator
  database role, and never returned, logged or audited. Uploaded images are decoded and encoded again. The mail server's
  address is checked when saved and at every connection.

### Changed

- **The operator console's sections are in a side panel** (the founder's request 2026-12-21, AUDIT B.136) instead of the
  row at the top: the same navy panel as the app's, with an icon for each section; it collapses to icons (remembered in
  this browser; the start below 1280 px) and is a drawer behind a menu button below 1024 px.
- **The developer library's package name is `@axemtra/api-client`** (was `@assettracker/api-client`; founder decision
  2026-12-21, ED-76, AUDIT B.138). It was never published, so nobody has to change anything; it goes to npm at the
  Cloud launch. The other packages are private and keep their names.

---

## 0.8.7 - 2026-12-21 - The product is Axemtra, Sign in with Google and Microsoft, Stripe for customers outside India, the Terms for an old sign-up, one R2 bucket

### Added

- **Stripe as a payment provider for customers outside India** (founder decisions 2026-12-18, ED-99, AUDIT B.132,
  INTERNATIONAL-PLAN 2.4; built without a Stripe account against a fake Stripe server): the provider kind `stripe` in
  the operator console (publishable key, secret or restricted key, webhook signing secret, encrypted; Stripe Tax on or
  off; USD, EUR, GBP and the other non-INR currencies, never INR). Test connection reads the account (country, default
  currency) and prepares the Starter and Pro products. The checkout is a Stripe Checkout Session (subscription mode)
  at our price list's price the browser goes to and comes back from; Stripe Billing renews and retries; our
  subscription follows Stripe's signed webhooks (renewals, past due -> grace -> Free, cancellation, plan changes).
  **We are the seller: every Stripe payment gets our own invoice** (our series, an export of services, the customer's
  language and currency) and every refund our credit note; with Stripe Tax on, the tax Stripe added is shown apart on
  our invoice. Never offered to, and refused for, a customer the evidence places in India; an Indian card is refunded.
  Paddle and Stripe can be offered side by side (the customer chooses in Pay with). The opt-in test-mode check
  `apps/api/scripts/stripe-live-test.mjs`. Migration **0990** (`billing_invoice.foreign_tax_amount`,
  `foreign_tax_label`; numbered 0990 so a parallel branch can add one after 0960).
- **`BILLING_EXPORT_UNDER_LUT`** (default true): an export of services without a Letter of Undertaking (false) is
  invoiced with IGST taken out of the price paid, for the refund claim; the accountant confirms which (ED-99).
- **Sign in with Google and Sign in with Microsoft** (ED-98, AUDIT B.130; M4-SHA-01, launch checklist P6): OpenID
  Connect's authorization code flow with PKCE (`S256`), `state` and `nonce` in a sealed, one-use, 10-minute cookie
  (`__Host-at_oidc`); the ID token checked on the server (RS256 only, the provider's JWKS cached an hour and fetched
  again for an unknown key at most once a minute, issuer, audience, expiry with 120 s of skew, nonce); no provider token
  kept. Google: the identity is `sub`, the email trusted only with `email_verified`. Microsoft: one multi-tenant
  registration (`MICROSOFT_OIDC_TENANT`, default `common`), the issuer matched to the token's own tenant, the identity
  `tid:oid`, the email trusted only with the optional claim `xms_edov`. A verified email links the login of that email
  at the first sign-in; Account > Security links (with the password) and unlinks; an Administrator's email change
  drops the links. The second factor is still asked (and an organisation's MFA policy still applies). Sign-up with a
  verified email needs no confirmation mail (name, password and the Terms still asked), then the usual Create your
  organisation step. Several organisations: the usual choice. Throttled with the password sign-in's per-address
  budget; audited (`auth.federated_signin`, `auth.federated_identity.linked`, `auth.federated_identity.unlinked`); the
  "New sign-in" email and the device cookie as for a password.
- **Web:** the buttons on the sign-in and sign-up pages (only for the providers switched on), the callback pages
  `/auth/callback/google/` and `/auth/callback/microsoft/`, the sign-up form after the provider, and the **Google and
  Microsoft** section of Account > Security (Link, Unlink); six languages.
- **API:** 9 operations (`GET /v1/auth/federated/providers`, `POST /v1/auth/federated/{provider}/start`,
  `POST /v1/auth/federated/callback`, `POST /v1/auth/federated/continue`, `GET /v1/auth/federated-identities`,
  `POST /v1/auth/federated-identities/{provider}/start`, `POST /v1/auth/federated-identities/{provider}`,
  `DELETE /v1/auth/federated-identities/{provider}`, `POST /v1/signup/federated`), six problem codes, the login answer's
  `signup_details_required` status and `federated` ticket ([developers/changelog.md](developers/changelog.md)).
- **Settings:** `GOOGLE_OIDC_CLIENT_ID`, `GOOGLE_OIDC_CLIENT_SECRET` (or `_FILE`), `MICROSOFT_OIDC_CLIENT_ID`,
  `MICROSOFT_OIDC_CLIENT_SECRET` (or `_FILE`), `MICROSOFT_OIDC_TENANT`; each provider off until its id and secret are
  set (the founder registers the two apps: FOUNDER-TODO).
- **Database:** migration `0980_federated_signin.sql` (expand only): `external_identity.email` and `linked_via`,
  `mfa_challenge.first_factor`, `signup_request.federated_provider` and `federated_subject`.
- **Tests:** a stand-in OpenID provider (`apps/api/test/support/fake-oidc.ts`: keys made at run time, its own JWKS,
  Google-style and Microsoft-style issuers) and the e2e suite `test/auth/federated-signin.e2e.test.ts`.

### Changed

- **One Cloudflare R2 bucket instead of two** (the client's choice, 2026-12-21; ED-97 amended, AUDIT B.135): the bucket
  is `axemtra`, the files in `tenants/`, the database backups in `db-backups/`. The server provider's automatic backups
  are now required, because one R2 key reaches the whole bucket. No customer-visible change.
- **CI's Expo version check allows 21 days** (was 7; founder decision 2026-12-21, `scripts/ci/expo-versions.mjs`): the
  14 days a new release must age before we install it, plus a week to update. `expo-camera` 58.0.15 and
  `expo-file-system` 58.0.18 (both of 2026-12-12) are due from 2026-12-26.
- **The product name is Axemtra, the domain axemtra.com and the store id `com.axemtra.app`** (founder decisions
  2026-12-18, the client's final choice; ED-100, AUDIT B.134; the name **Trackora**, chosen earlier the same day and
  built on main in B.133, was superseded the same day before anything was pushed or released): the web app (titles, logo text, every text in six languages), the phone app (`app.json` `name`, iOS and Android display
  names, permission texts, launch screen), mails (subject, text, footer, the default sender `MAIL_FROM`), invoices,
  credit notes and label PDFs, the App Review demo organisation and its sheet, the checkout's merchant name, the
  authenticator issuer (`TOTP_ISSUER` default), push notifications, the webhook `User-Agent` (`Axemtra-Webhooks/1`)
  and the Snipe-IT importer's, the recovery codes file (`axemtra-recovery-codes.txt`), the website and docs site
  defaults (`productName`; the guides and the contract are now written with Axemtra), the contract's `info.title` and
  the Postman collection's name and file (`docs/developers/axemtra.postman_collection.json`). **Addresses on
  axemtra.com:** the website and docs defaults (`domain`, `docsUrl`, `siteUrl`, `supportEmail`), the shared support
  address `support@axemtra.com`, the phone app's built-in `https://app.axemtra.com` and `https://axemtra.com`, the
  contract's server host and the Postman `baseUrl` (`app.axemtra.com`), the Coolify examples (`APP_DOMAIN`,
  `SITE_DOMAIN`, `DOCS_DOMAIN`, `MAIL_FROM=Axemtra <noreply@axemtra.com>`), the runbook's R2 CORS origin and DNS
  records (`status.axemtra.com`), the developer docs and guides. **Store id:** the iOS bundle identifier and the
  Android package are `com.axemtra.app` (were `app.assettracker.mobile`; permanent after the first store upload; an
  old development build on a phone is a different app, reinstall). Still configurable where it was: `NEXT_PUBLIC_SITE_PRODUCT_NAME`,
  `NEXT_PUBLIC_DOCS_PRODUCT_NAME`, `TOTP_ISSUER`, `MAIL_FROM`. Internal names unchanged (`@assettracker/*`, folders,
  databases and roles, variables, images, cookies, the Expo slug and `assettracker://` scheme). The earlier draft
  spelling "Trackrova" is gone.
- The adapter interface's `merchantOfRecord` is now `externalBilling` (Paddle and Stripe); the subscription answers
  `renewed_by` (`paddle`, `stripe` or null) next to `merchant_of_record` (Paddle only).

### Fixed

- **The time labels under the operator console's Usage charts no longer overlap** (the founder's report 2026-12-18:
  "Dec 17" ran into "Dec 18, 12 PM" at the right end): the labels are now chosen by their approximate width, and one
  that would touch its neighbour or the last label is left out (`axisLabels` in
  `apps/web/src/components/operator/usage-chart.tsx`, with a test over five chart widths).
- **A sign-up started before 0.8.5 no longer creates or joins an organisation without the Terms** (lawyer brief F-6,
  AUDIT B.131): a sign-up's second step (`POST /v1/signup/organisation`, `/join`, `/checkout`) uses the request's
  acceptance only when it is of the texts in force (`LEGAL_TERMS_VERSION`); a request without one (from before 0.8.5)
  or of older texts asks for the box (`terms_acceptance_required` in the step) and needs `accept_terms: true`, else
  `422` at `/accept_terms` before anything is created, paid for or used up. The tick is recorded on the request and on
  the login (`terms_source: accepted` in the audit entry). The web's **Create your organisation** page (the email's
  link and the sign-in's resume) shows the shared box with its own line (six languages). The unused
  `AuthService.acceptSignupInvitation` (it made a login without an acceptance) is removed, and
  `acceptProvenInvitation` now requires the acceptance.

### Not included

- The phone app keeps email and password (Google and Microsoft there need `expo-auth-session`, not a dependency yet).
- An organisation's "only sign in with Google / Microsoft" rule; the operator-console form for the provider keys.

---

## 0.8.6 - 2026-12-18 - The server set-up for Coolify with the database on the server, invited people agree to the Terms, the main site of an organisation, Prices page checks, the Terms carried to a new organisation

### Added

- **The server set-up for Coolify** (ED-97, AUDIT B.126; F-16): `deploy/coolify/docker-compose.yml`, the Cloud on one
  server (pgbouncer, clamav, the one-shot `migrate`, api, worker, scheduler, and the web app, website and docs sites
  as our own static images with their security headers and CSP) behind Coolify's proxy, routed by labels:
  `app.<domain>` (the app; `/v1`, `/healthz` and `/readyz` straight to the api), `<domain>` (website),
  `docs.<domain>` (docs). Every setting from the environment, explained in `deploy/coolify/.env.example`; no secret in
  any file; the master key is a file on the server mounted read-only; no port published; containers
  non-root, read-only and without capabilities; resource limits for 4 vCPU / 8 GB. New images `apps/site/Dockerfile`
  and `apps/docs/Dockerfile`; the web image takes its `NEXT_PUBLIC_*` settings as build arguments.
- **The database on the server** (founder 2026-12-18, ED-97 amended, AUDIT B.128): `deploy/coolify/database.yml`, its
  own Coolify resource (deploying the app never restarts it): PostgreSQL 18 with pgBackRest, running as `postgres` with
  a read-only filesystem and no published port, only the five application roles allowed over the network (the
  superuser through `docker exec` only), the roles made on the first start, settings for sharing the server; WAL to
  an R2 bucket of its own every minute, nightly full backup and logical dump, a midday differential, as Coolify
  scheduled tasks. `deploy/coolify/db-restore.sh` restores it on the server (latest or a point in time), timed. The
  managed database stays possible later with one variable (`POSTGRES_HOST`).
- **Runbook** [deploy-coolify.md](engineering/runbooks/deploy-coolify.md): the server and its size, Coolify, the
  database on the server with its backups, the R2 buckets and the files bucket's CORS rule, DNS, the first deploy,
  migrations, deploys and their downtime, rollback, restoring the database and the drill on the real server, what to
  watch, monitoring, the checks after a deploy, and moving to a managed database later.
- `deploy/coolify/local-test.sh` (both production files on one machine with stand-ins for R2, the mail provider and
  Coolify's proxy; a full backup, the database's volume deleted, a restore into a new volume timed until the app
  answers again) and `deploy/coolify/smoke.sh` (the after-deploy check through the proxy, also against the real
  server).
- **Main site (head office) of an organisation** (AUDIT B.127, migration 0960): an organisation may mark **one** location
  as its main site (`is_main_site` on `Location`, settable on create and update by whoever has `location:manage` without
  a location scope; a location-scoped principal gets `403 forbidden`). Setting it moves the mark from the previous main
  site (which gets a new version and its own `location.updated` audit entry); archiving the main site clears it. The
  database holds the rule: a partial unique index `location_one_main_site_uq (tenant_id, is_main_site) where
  is_main_site` and the check `location_main_site_live` (never archived); RLS is the table's own. `GET /v1/locations`
  gains the filter `main_site=true|false`. The web's **New asset** form and the phone's **Create asset** start with the
  main site as the Location (a starting value the user can change or clear); the API itself never fills a location in,
  and imports are unchanged (an empty location column still means no location). The Locations tree and details show a
  **Main site** badge; Edit has the setting. Guide 12.
- **Prices page checks** in the operator console (B.127), never blocking a save, in a **Check these prices** banner:
  yearly more than 12 monthly payments or less than 8 (a discount above a third); Pro not more expensive than Starter in
  a currency (monthly or yearly); a currency more than 2 times out of line with the median of the others after
  conversion with a fixed table of approximate exchange rates (`apps/web/src/lib/operator/price-checks.ts`, dated
  2026-12-17; no live rate source). The existing warning for an exception whose currency has no prices (customers pay
  in INR) now names the country ("Switzerland (CH)").
- **Country picker** for the Prices page's currency exceptions: a searchable list of countries in the operator's
  language written with the code ("Canada (CA)") replaces the two-letter text box; the stored value is still the code
  (`CountrySelect` gained `withCode`).
- **"Already added" note in Add provider** (Payment providers, B.127): under each provider type that already has
  accounts, "Already added: RP (Test, Enabled); ...", so a second account of a type is deliberate.

### Changed

- **Recommended server: 8 vCPU / 16 GB / 320 GB** (was 4 vCPU / 8 GB for the pilot): the database, GlitchTip and
  Coolify's image builds share it (the memory budget in deploy-coolify.md section 3, capacity.md section 7).
- The app's file connects to the database without TLS by default (the database is on the same server); every memory
  limit is a variable; ClamAV reloads its signatures in place (about 1 GB less at the daily update).
- `docker/backup/Dockerfile` is built from the repository root (it also carries the roles script and the database's
  `pg_hba.conf`).
- **Invitations ask for the Terms of Service and the Privacy policy** (lawyer brief F-6, the part left open in 0.8.5;
  AUDIT B.125). The invitation email (an Administrator's invitation and the first Administrator's invitation from the
  operator console or `tenant:bootstrap`) says that accepting means agreeing to the two texts and links them on the
  website (`SITE_URL`, its first entry) in the email's language, like the sign-up page. The accept-invitation page has
  the same required checkbox as the sign-up (one shared component now). `POST /v1/auth/invitations/accept` requires
  `accept_terms: true` (`422` at `/accept_terms` otherwise, the link is not spent) and keeps the time and
  `LEGAL_TERMS_VERSION` on the login, exactly as a sign-up does (`terms_accepted_at`, `terms_version`, in the data
  export); the `invitation.accepted` audit entry carries `terms_version` (sign-ups' too). Not asked: a person with a
  login who joins or creates another organisation inside the app (since AUDIT B.129, below), and the App Review demo
  account (see AUDIT B.125).
- **Website wording** (apps/site, all six languages): the home page's features headline is now "Everything you need to
  track your assets, nothing you don't" (was "Everything a small IT team needs, nothing it does not"); the tagline (also
  the pages' meta description), the home eyebrow, the "Who is it for?" answer and the help page lead say "schools,
  nonprofits and businesses" instead of "small teams" / "small organisations". Plan and price facts are unchanged (the
  Free plan's summary still says "a small school or team getting started", which describes the Free plan).
- **A signed-in person's new organisation carries their Terms acceptance, or asks again** (lawyer brief F-6, founder
  decision 2026-12-18; AUDIT B.129). Creating an organisation or joining one that invited you from the user menu
  (`POST /v1/auth/new-organisation`, `POST /v1/auth/new-organisation/join`) records the Terms acceptance on the new
  login, in the same transaction that makes it: the newest acceptance of the version in force
  (`LEGAL_TERMS_VERSION`) on any of the person's logins is copied with its own time; when there is none (never, or
  only an older version) the request needs `accept_terms: true` (`422` at `/accept_terms` otherwise; nothing is created,
  paid for or used up) and the acceptance is recorded now. `GET /v1/auth/new-organisation` says which
  (`terms_acceptance_required`); the web's Create an organisation dialog shows the shared Terms box above Join and
  Create (and above a paid plan's choice) only then. The `invitation.accepted` audit entry's meta adds `terms_source`
  (`carried` or `accepted`). No migration, no new privilege: each login's acceptance is read in its own
  organisation's transaction.

---

## 0.8.5 - 2026-12-17 - Backups with a timed restore drill, monitoring ready to switch on, the load test, security hardening, the lawyer's pack, privacy fixes, cancelling an organisation, the storage clean-up, phone push notifications, the App Review organisation, usage views in the operator console

### Added

- **Privacy fixes from the lawyer's pack** (ED-93, AUDIT B.121, migration 0880; lawyer brief F-1, F-2, F-3, F-6, F-7,
  F-8, F-9):
  - **Retention periods** for records kept forever until now, deleted by the daily retention job as the retention
    role in batches, each batch in the operator audit (`operator.retention.records_purged`), and by
    `cli retention:run`: ended sessions after 90 days (`RETENTION_SESSION_DAYS`), the security log after 12 months
    (`RETENTION_SECURITY_EVENT_MONTHS`), the operator audit after 24 months except its purge, erasure and billing
    records (`RETENTION_OPERATOR_AUDIT_MONTHS`), notifications after 12 months (`RETENTION_NOTIFICATION_MONTHS`),
    Contact support messages 24 months after their last change (`RETENTION_SUPPORT_REQUEST_MONTHS`), ended sign-ups
    after 30 days (`RETENTION_SIGNUP_DAYS`; a scheduled sweep replaces the 1-in-100 sweep at sign-up). Every period
    is a proposal to confirm with the lawyer. The Cloud keeps request logs 30 days
    ([runbook](engineering/runbooks/request-log-retention.md)).
  - **Terms of Service and Privacy policy at sign-up**: a required checkbox with links to the website; the API refuses
    a sign-up without it (`422`) and keeps the time and the version (`LEGAL_TERMS_VERSION`) on the login, in the data
    export. The sign-in page, the Help page (Terms and privacy) and the account menu link both texts.
  - **Erase a person without a login** (Administrators, person page > Erase; `POST /v1/people/{id}/erase`): a
    confirmation says what is removed and what stays as "Erased person"; the scheduler erases them within minutes,
    exactly as `person:erase`, recorded in the audit log.
  - **Erasure clears every copy of the address**: the organisation's sign-up email, the operator console's owner
    address, the sign-ups and the security events naming it (the audit log's old values and billing records are kept
    on purpose). A test searches every text and JSON column of the database for the address.
  - **"New sign-in" email**: after a sign-in on the web or the phone from a device not seen for the person in 90 days
    (`NEW_LOGIN_KNOWN_DEVICE_DAYS`), with the time, the device and a "This wasn't me" link, in the person's language;
    never for the first sign-in of an account or support sessions, at most 3 an hour (`NEW_LOGIN_MAILS_PER_HOUR`). The
    browser is recognised by a new cookie `__Host-at_device` (random, 400 days), the phone by its device id.
- **Cancelling an organisation** (M6-TOPS-02, ED-94, AUDIT B.122; migration 0890; runbook
  [organisation-lifecycle.md](engineering/runbooks/organisation-lifecycle.md)). Operator console > Organisations >
  Actions: **Cancel organisation...** (reason required, 7-365 days until deletion, default 30,
  `ORGANISATION_CANCEL_RETENTION_DAYS`), **Undo cancel...** (back to active, or still suspended) and **Legal hold...**;
  all audited. A cancelled organisation is refused like a suspended one (`403 tenant-inactive`), its data kept; its
  Administrators are emailed in their language at once and 7 days before (`ORGANISATION_PURGE_NOTICE_DAYS`) with the
  day and how to ask support for their data (`tenant:export`). The scheduler's daily `tenant.lifecycle` job purges it
  after the window (never before the last notice; a late notice moves the day) and writes a tombstone without personal
  data (`identity.tenant_tombstone`, also by `tenant:purge`). A legal hold stops every deletion. Reactivate is refused
  while cancelled. New metric `organisation_lifecycle_total`, alert `OrganisationPurgeFailed`.
- **The storage clean-up after 12 months over the plan** (M6-TOPS-05, ED-94, AUDIT B.122; migration 0895), **switched
  off** (`STORAGE_CLEANUP_ENABLED=false`) until the Terms of Service state it. Switched on: warnings 30 and 7 days
  before (`plan.storage_cleanup_warning`, in the app and by mail, six languages; a late warning moves the day), a full
  data export first, then the oldest files removed down to the limit, never further; never files of open repairs,
  unfinished stocktakes or imports, signatures of open check-outs, files uploaded in the last 30 days, nor anything of
  invoiced plans, a legal hold or a cancelled organisation; back under the limit resets it; a stopped removal resumes
  without removing twice. The record stays ("This file was removed on ..."), each removal audited. The plan banner and
  Settings > Plan and billing show the day (`storage_cleanup_on`); the monthly over-storage mail names it from month
  11. New metric `storage_cleanup_total`, alert `StorageCleanupBlocked`.
- **Notifications on the phone** (M6-MOBL-03, ED-95, AUDIT B.123; Cloud only, off unless `PUSH_ENABLED=true`;
  [guide 29](guides/29-phone-notifications.md)): Me > **Notifications on this phone** (off by default; the phone asks
  for its permission only when it is turned on) registers the phone's Expo push token for that sign-in
  (`GET`/`PUT`/`DELETE /v1/auth/push-device`). The worker sends through Expo's push service (100 messages a request,
  retried 1, 2, 4, 8 minutes, receipts read after 15 minutes) with generic text in the person's language and ids
  only; tapping one opens the asset card, else Home. Which events follows a new **Phone** column of Notification
  settings (`push`; on by default for what needs attention soon, off for reports and digests). The token is deleted
  with the sign-in (sign-out, revocation, a new sign-in on the same phone, account deletion, an erased person) and when
  Expo reports the app uninstalled. `EXPO_ACCESS_TOKEN` (optional, Expo's enhanced security). Real delivery needs an
  EAS build of the app (an Expo account): Expo Go on Android cannot receive remote notifications since SDK 53.
- **The App Review demo organisation** (M6-MOBL-01, ED-95, AUDIT B.123;
  [store-readiness.md](engineering/store-readiness.md)): `cli demo:review-tenant [--slug app-review] [--reset]
  [--new-password] [--sheet file.pdf]` creates (or checks) a Pro organisation of made-up data (200 assets with labels,
  people, loans, a loaner pool, an open stocktake, licences) with one reviewer login: Asset manager, never expires, no
  two-step verification, which cannot manage users, the plan or billing, turn on two-step verification or create or
  join another organisation. The password is generated and printed once; `--sheet` writes a printable sheet with the
  sign-in steps and six label QR codes that stay valid across resets. The reset is idempotent; the scheduler can run
  it every night at 03:00 UTC (`APP_REVIEW_NIGHTLY_RESET`, `APP_REVIEW_TENANT_SLUG`).

- **Usage and errors per organisation in the operator console** (M6-TOPS-03, ED-96, AUDIT B.124, migration 0940;
  [operator-console.md](engineering/operator-console.md) section 7b, [monitoring.md](engineering/monitoring.md)
  section 3a): every api, worker and scheduler process counts each organisation's requests in memory (by route
  pattern and status: 4xx, 5xx and 429 apart, total time and a small latency histogram for p95) and its background
  jobs per queue (completed, failed, skipped), and adds them every minute to one row per organisation and UTC hour;
  several processes add to the same rows. 30 days of hours, 13 months of days. The console's new **Usage** page
  ranks the busiest organisations over 24 hours or 7 days (by requests, server errors or p95) and shows one
  organisation's usage: totals, requests, errors and p95 over time (accessible charts with their numbers as a
  table), the slowest route patterns, jobs, import and export runs and its size. Organisations gains a **Usage
  (24 h)** column (sortable), a **Usage** filter and a **Usage** action. No IP address, user, email or URL is
  stored: organisation ids, route patterns and counts only. Opening an organisation's usage is in the operator audit
  log. Optional Prometheus gauges of the top N organisations (`USAGE_METRICS_TOP_N`, off by default). Measured
  overhead: about 0.45 µs of CPU per answered request (2 million calls over 200 organisations and 40 route patterns, three runs 439 to 472 ns; under 0.4 MB of memory for 200 organisation-hours); a flush of 200 organisation-hours takes about 15 to 18 ms on PostgreSQL 18 (114 ms the first time in an hour, when the rows are inserted), the summary refresh about 17 ms.
- **The lawyer's pack** (documentation only; M4-CLD-03, M6-SEC-04, M6-GTM-02 drafts ready; AUDIT B.120), in
  `docs/legal/`, every file a draft for the lawyer and not legal advice: `lawyer-brief.md` (the product, our roles,
  the documents needed with SCC/IDTA notes, the product rules the Terms must state, the discrepancies between the
  website's privacy, terms and security drafts and the code, product gaps, open questions), `data-inventory.md` (every
  category of personal data with fields, source, purpose, role, storage, retention and the exact deletion mechanisms
  from the code; phone permissions; cookies and browser storage by name), `subprocessors.md`,
  `security-page-draft.md`, `incident-response.md` (deadlines to confirm with the lawyer) and `support-process.md`
  (response targets as a proposal). The website's legal drafts are unchanged.

- **Database backups and the timed restore drill** (M6-MON-03, AUDIT B.117; [runbook](engineering/runbooks/backup-and-restore.md)):
  PostgreSQL 18 with pgBackRest 2.60.1 (`docker/backup/`): continuous WAL archiving (at least once a minute) and a
  nightly full backup to an S3-compatible bucket (Cloudflare R2 in production), encrypted before upload, 35 days of
  point-in-time recovery, a nightly encrypted `pg_dump` as a second line, backup metrics and a heartbeat ping. A local
  overlay (`docker/backup/compose.backup.yml`) runs it against a MinIO standing in for R2, and
  `scripts/backup/restore-drill.sh` proves it end to end: restore the latest state and a point in time into fresh
  volumes, every table and every role, policy and grant compared exactly, migrations clean, the api signed in on the
  restored database, one organisation's data from a side server, the logical dump restored; timings against RPO 15
  minutes and RTO 4 hours.
- **`tenant:export --slug <slug> --out <file.zip>`** (CLI): one organisation's full data export (the Settings > Data
  export archive) written to a file from any database, under that organisation's row-level security; how one
  organisation's data is given back from a restore.
- **Error tracking ready for GlitchTip** (M6-MON-01): api, worker, scheduler, web and phone report errors to a
  Sentry-compatible DSN (`SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_SENTRY_DSN`; off when empty) through a
  small reporter of our own; never a user, IP, body, header, cookie or query string, and emails and secrets scrubbed
  from every text. The web has an error page with Try again.
- **Internal `/status` and new metrics** (M6-MON-01): the api's ops port answers `/status` with every dependency in
  detail (database through PgBouncer, sign-in database, jobs and the worker's last job, storage, mail, connections,
  database size, WAL archiving); new gauges `dependency_up`, `jobs_oldest_ready_age_seconds`, `jobs_failed_last_hour`,
  `worker_last_job_completed_age_seconds`, `db_server_connections`, `db_size_bytes`,
  `db_wal_last_archived_timestamp_seconds`, `db_wal_archive_failures`.
- **Alert rules and runbooks** (M6-MON-02): 26 Prometheus-format rules (28 with ED-94's two) for Grafana Cloud
  (`docs/engineering/monitoring/alert-rules.yml`, checked and unit-tested with promtool) and runbooks in
  `docs/engineering/runbooks/` (service down, database full or slow, queue backed up, backup failed, backup and
  restore, a suspected leak between organisations, payment webhooks failing, mail not sent);
  [monitoring.md](engineering/monitoring.md).

- **Load test and capacity model** (M6-MON-04, AUDIT B.118): `loadtest/` (k6, an imitated 4 vCPU / 8 GB server, 402
  organisations and 1.8 million assets, the realistic request mix, sign-in bursts and floods) and
  [engineering/capacity.md](engineering/capacity.md): one 4 vCPU / 8 GB server serves about 50 requests a second well
  (about 250 organisations or 1 million assets); CPU breaks first; the pilot on 4 vCPU / 8 GB, the launch on 8 vCPU /
  16 GB plus the standby. The on-demand CI workflow **Load test smoke** (`.github/workflows/loadtest.yml`).

- The production web image (`apps/web/Dockerfile` target `runtime`, compose service `web-static` in the profile
  `static`): the export, its headers and policy and the `/v1` proxy in one small Node image on port 8080.
- `serve-static.mjs --files-origin=<url>` (`WEB_FILES_ORIGIN`, default `http://localhost:9000` outside production)
  and `--api-origin` (`WEB_API_ORIGIN`): where pictures, attachments and the API may come from.

### Changed

- `tenant:purge` refuses an organisation on legal hold and writes a tombstone (ED-94).
- The api's database pool is **20** connections by default (`DB_POOL_MAX`, was 10): with 10 the api queued while
  PostgreSQL still had CPU left.
- When the api cannot get a database connection in time it answers **`503` `unavailable` with `Retry-After: 5`**
  instead of a `500`.

---

### Security

- The public `/readyz` and `/v1/health` no longer show a failed dependency's error message (host and role names);
  they answer `"error": "unavailable"` and the message is logged.

- **An enforcing Content Security Policy for the web app, the website and the docs** (SR-16, ED-92, AUDIT B.119).
  `pnpm build` writes each page's own script policy into the page (`script-src 'self'` and the SHA-256 hashes of
  that page's inline scripts; the web app also the payment providers' script hosts); the static servers and the new
  production web image send everything else (`default-src 'none'`, `object-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'`, `form-action` limited, images and fetches only from our origin, the files origin and the
  payment providers). No `'unsafe-inline'` or `'unsafe-eval'` for scripts. A blocked script or request shows a
  message in the browser console; every test run fails on one.
- More response headers: `Cross-Origin-Resource-Policy: same-origin` and `X-Permitted-Cross-Domain-Policies: none`
  (the three sites and the API), `Origin-Agent-Cluster`, `Permissions-Policy` also denies USB, serial, HID,
  Bluetooth, MIDI and screen capture; HSTS also on `/v1` answers through the web server behind HTTPS. The static
  servers answer only GET and HEAD (405 otherwise), and error answers are never cached.
- **Hardened containers**: migrate, api, worker, scheduler and the web image run with a read-only root filesystem,
  no Linux capabilities and `no-new-privileges`, as the non-root user `node`; `/tmp` is a small tmpfs (the worker's
  a volume). The compose smoke test checks it.
- **Nightly DAST**: OWASP ZAP's baseline scan of the web app and its API scan of every operation of the contract,
  against a local production-like stack (`scripts/ci/dast.sh`, `.github/workflows/dast.yml`).

### Fixed

- Found by the first DAST run: **Snipe-IT Test connection** answered 500 for a token with a line break or another
  control character; the token is now trimmed and must be visible ASCII (422 otherwise). **Billing details** (and any
  other request) answered 500 when a text held the NUL character, which the database cannot store; such input is now
  refused with 422 (400 in a query or path).


## 0.8.4 - 2026-12-16 - Paddle, the Merchant of Record outside India

### Added

- **Paddle as the Merchant of Record for customers outside India** (INTERNATIONAL-PLAN step 4, plan decision 37,
  ED-89, AUDIT B.116, migration 0870; built without a Paddle account: the client's sandbox check is pending,
  FOUNDER-TODO). Paddle sells our plans to customers outside India: it adds and files their VAT or sales tax, renews
  and retries the subscription, and issues the invoice.
  - Operator console: **Add provider > Paddle** (client-side token, API key, notification secret, tax category; the
    environment from the token). **Test connection** also prepares Paddle's Starter and Pro products once.
    **Currencies accepted**: USD, EUR and GBP when not set, any of Paddle's currencies, never INR. **Refund...** of a
    Paddle payment is a Paddle adjustment (pending until Paddle approves it; Paddle issues the credit note).
  - Plan and billing: for a paying country outside India Paddle is offered first. The checkout is Paddle's overlay
    (Paddle.js) for a Paddle transaction at our price list's price (no price sync: a non-catalog price per checkout);
    Paddle shows the local tax on top. A Paddle subscription says Paddle bills it; **Update payment method** (Paddle's
    page) after a failed renewal; Cancel and Change plan go through Paddle (a change is prorated by Paddle with the next
    renewal); Paddle's invoices are listed as **Issued by Paddle** and download through our API. Texts in en, hi, es,
    fr, de, ar.
  - Our subscription follows Paddle's webhooks (`Paddle-Signature` checked, the state always fetched): a renewal
    moves the period, past due starts the grace, a cancellation or pause ends it at the period end, and Paddle's
    subscription is cancelled when our grace lapses. Our renewal job never charges a Paddle subscription and no GST
    invoice of ours is issued for its payments.
  - A customer in India never buys through Paddle: refused before paying when the billing country, the connection's
    country or the card of the last payment says India (`409 payment-location-mismatch`, nothing charged); refunded in
    full through Paddle (its subscription ended) when Paddle's checkout collected an address in India.
  - API (additive): the provider kind `paddle`, `subscription.merchant_of_record`, `update_payment_url` filled for a
    Paddle subscription after a failed renewal, `issuer` on the invoices, the provider settings `tax_category` and
    `product_ids` (Paddle only), `502` on Cancel subscription. The opt-in sandbox check
    `apps/api/scripts/paddle-live-test.mjs`.

### Changed

- Billing details, a payer outside India: the last sentence now reads "If you pay through Paddle, Paddle adds your
  local VAT or sales tax and issues the invoice." (was "Your own sales tax or VAT is not added."), in the six languages.
- The edge's `Permissions-Policy` `payment=` also allows Paddle's checkout frames (`https://buy.paddle.com`,
  `https://sandbox-buy.paddle.com`).

## 0.8.3 - 2026-12-16 - The documentation site, the customer's location from evidence

### Added

- **The documentation site** (`apps/docs`, `docs.<domain>`, ADR 0013, AUDIT B.113; M6-GTM-01): a static Next.js
  export with the website's look (light, dark, System / Light / Dark, 375 px, axe-clean) that reads the Markdown of
  `docs/guides` and `docs/developers` at build time: **User guides** by topic (27 guides in ten groups), **Developers**
  (getting started, authentication, errors, pagination, idempotency, ETags, webhooks, the new **Rate limits** page,
  deprecation policy, API changelog, the Postman collection to download), the **API reference** (Redoc 2.5.4 in the
  brand's colours over the public contract: 332 operations with their curl samples; the operator console's 37 are not
  published; no "Try it": it would need CORS on `/v1` for the docs' origin), a static list of every operation, and a
  customer **Changelog** in plain words (`docs/guides/changelog.md`, kept by the release steps). Pagefind full-text
  search (`/` or Ctrl K) on a static host; sidebar, "On this page", heading anchors, copy buttons on code, previous /
  next, sitemap, robots, Open Graph, 404. Menus in English, Hindi, Spanish, French, German and Arabic (right to left;
  the pages stay English with a note until reviewed translations exist). `pnpm --filter @assettracker/docs dev` on port
  3006; `build` writes `apps/docs/out`.
- **Links to the docs, off until the domain is chosen:** `NEXT_PUBLIC_SITE_DOCS_URL` (website: the header's "Docs",
  the guide links, `/help/...` forwarding to `/guides/...`), `NEXT_PUBLIC_DOCS_URL` (web Help page),
  `EXPO_PUBLIC_DOCS_URL` / `CLOUD_DOCS_URL` (phone Help and support). Empty: everything links the website's `/help/`
  as before.
- **The customer's location from evidence** (AUDIT B.114, ED-88 amendment, founder decision 2026-12-16): the billing
  country typed in Billing details is no longer the only evidence of where a customer is. Each payment records the
  billing country, the country of the address the checkout came from (an offline DB-IP database, `IP_COUNTRY_DB`,
  updated monthly by `scripts/ops/ip-country-update.mjs`) and the card's issuing country as the payment provider
  reports it. The evidence is kept with the payment and on the invoice (migration 0860).
- Operator console: **Payments...** lists payments refused for the customer's location ("Refused") and shows a
  "Location" line per payment (billing country, IP country, card country, the decision); the **Sign-ups** page shows
  "Location mismatches in the last 30 days: N, of which refused: M". The API: `status` and `location` on the operator's
  payments, `location_mismatches` on the funnel, `location_refusal` on GET /v1/plan, `location_action` on the
  subscription, the problem `payment-location-mismatch`.

### Changed

- Developer docs: `authentication.md` and guide 19 give the per-plan rate limits (Free 60, Starter 120, Pro 600 a
  minute) instead of "120 for now"; the developer README keeps its repository notes out of the public site.
- CI: the i18n check has a `docs` set, the RTL check covers `apps/docs`, a new optional `docs-e2e` job.
- **A card or UPI issued in India pays in rupees with GST.** A payment in another currency made with an Indian card or
  UPI (or, when the provider does not report the card's country, from a customer whose billing or IP country is India)
  is refunded in full at once, nothing is activated or invoiced, and the plan page says: "Your card was issued in
  India, so this plan is billed in India in rupees with GST. Set India as the billing country in Billing details and
  pay again." A card issued outside India stays an export (in INR the GST is refunded, as in 0.8.1).
- **Renewals:** a saved card issued in India on a plan not in INR is never charged automatically; the renewal waits
  for the customer ("Approve your renewal" says why, in six languages): set India and choose the plan again in rupees,
  or approve with a card issued outside India.

### Fixed

- **Billing e2e failures caused by suites sharing one database** (AUDIT B.115; tests and a test option only, nothing
  changes for customers): CI on `main` failed once through PgBouncer in prices.e2e ("Create an organisation ... takes
  provider_id": 400 payment-verification-failed). The cause: payments-review.e2e ran the sweep of unfinished sign-ups
  with the clock 8 days ahead, and that sweep took every paid creation in the database that had not been claimed yet.
  It took prices.e2e's creation between its payment and its claim. A paid public sign-up has the same gap between
  payment and claim, which matches razorpay.e2e's paid sign-up failing once under load. The sweep now takes `only` (row ids, as the renewals and the checkout expiry already do),
  and the tests sweep only their own rows. Four more cross-suite problems found while repeating the billing suites are
  fixed too:
  - public-prices.e2e used plan-currency.e2e's country XJ, so its rule and its cleanup removed plan-currency's rule;
    it now has its own codes, XE and XF.
  - prices.e2e reads the country currencies and replaces the whole list, which could undo another suite's change. That
    read and replace, and every other suite's change to the list, now hold one lock.
  - The ETag test of the public price list asks again when another suite changed the list between its two requests.
  - payments-review's unsigned-PayU test uses fresh addresses: the fixed ones reached the per-address limit after six
    runs.

## 0.8.2 - 2026-12-16 - Arabic, the security reviews' fixes, payers outside India

Step 3 of the international plan (plan decision 37): the right-to-left groundwork for Arabic, then the Arabic
translation itself (a beta draft until a native speaker has reviewed it; nobody sees it until the operator switches
Arabic on).

### Added

- **Payers outside India** (AUDIT B.112, ED-88 amendment): Settings > Plan and billing says above the plans which
  currency the prices are in and why ("Prices in USD because your billing country is United States. Change it in
  Billing details.", the default country while no billing details are entered, or "Prices in INR: prices in USD are not
  available yet." while that currency has no prices); GET /v1/plan answers currency_reason, paying_country,
  wanted_currency, 	ax_note and 
o_payment_option.
- **Currencies accepted** per payment provider in the operator console (Name and settings..., and Add provider):
  a new checkout is offered only the providers that take the payer's currency (INR by default; Cashfree and PayU take
  recurring payments in INR only; Razorpay other currencies by card once International payments is activated on the
  account). When none takes it, the plan page says "There is no way to pay in USD online yet" and shows the prices
  without buttons. The availability list warns about a rule for a currency its provider does not accept and about a
  priced currency no enabled provider accepts. Renewals of existing subscriptions are not affected.
- **Arabic (beta)** (AUDIT B.108): a complete first draft of every text in Modern Standard Arabic: the web app
  (6,465 texts), the e-mails (108), the notifications (135), the GST invoice and credit note PDF (27), the phone app
  (1,338, with its iOS permission texts) and the public website (403, every page under `/ar/` with the beta note).
  Every plural text has Arabic's six forms (zero, one, two, few, many, other); numbers, dates and amounts come from the
  person's regional format with Western digits (`ar-AE` by default); percentages use the Arabic `٪`. The operator
  offers it from console > Languages, shown as "العربية (beta)"; the phone takes it from the server's choice and
  mirrors. Glossary for the reviewer: [translations/glossary-ar.md](translations/glossary-ar.md).

- **Right-to-left layouts** (AUDIT B.106): with a right-to-left language the web app mirrors: `<html dir="rtl">`, the
  sidebar on the right, the first table column on the right, menus, selects, tabs and tooltips placed and keyed by
  Radix's `DirectionProvider`, toasts at the bottom left and swiped to the left, drawers and slide-ins from the
  mirrored side, back/next chevrons, arrows, sign in/out, send, undo and the sidebar's panel icons mirrored. Numbers,
  asset tags, e-mail addresses, phone numbers, web addresses and numeric fields stay left to right; the activity
  charts keep their time axis left to right. Text values inside a right-to-left sentence are isolated (U+2068/U+2069)
  on the web and the phone. The website is ready for Arabic pages (`<html dir>` from `RTL_LANGUAGES`).
- **Phone app right to left:** when the server's language is right to left the app switches `I18nManager` and restarts
  once (`reloadAppAsync`, with a guard against reload loops); logical styles throughout (46 keys converted), mirrored
  directional icons, the tab bar mirrors with the layout. Not yet tried on a device.
- **Arabic invoice and credit note PDFs:** Noto Sans Arabic (SIL OFL) is embedded; mixed Arabic, Latin and number runs
  are put in visual order with the Unicode bidi algorithm (`bidi-js` 1.1.0) and a right-to-left document is laid out
  mirrored. Checked against Chrome with the same font.
- **CI:** `scripts/ci/rtl-check.mjs` ("Layouts use logical directions", also in the web's and the website's `lint`)
  refuses physical directions (`ml-`, `pr-`, `left-`, `text-right`, `border-l`, `marginLeft`...); the phone's lint has
  `scripts/check-rtl.mjs`. A mock Playwright spec (`e2e/rtl.spec.ts`) runs the main screens right to left with axe.

### Changed

- **The tax sentence follows the price** (AUDIT B.112): "Prices are before GST; 18% GST is added." only for prices in
  INR (a payer outside India is also told that a card issued abroad gets the GST back); in another currency "Prices are
  before tax." and that such a payment is made with a card issued outside India without GST. A renewal in another
  currency no longer says "incl. GST". Billing details outside India now states the GST rule of 2026-12-15 ("GST is
  added when you pay with a card or UPI from India. If you pay with a card issued outside India, the invoice is an
  export of services without GST.") instead of "Outside India no GST is charged". The website's note for other
  currencies no longer says that local taxes are added. All texts in Hindi, Spanish, French, German and Arabic.
- **UPI AutoPay only for INR** (AUDIT B.112): a payment in another currency is by card (no choice shown; the mobile
  number is needed where the card needs it); method: upi for a checkout or renewal approval outside INR is 422 at
  /method.
- Operator console: **Rename...** of a provider is **Name and settings...** (the label, the first-payment method and
  the Currencies accepted); a PATCH of a provider keeps the settings it does not name.
- **Web and website:** 243 physical direction utilities and CSS properties rewritten to logical ones (231 in the web
  app, 12 on the website); `DrawerContent side` is `start` / `end`; the slide-in animations are `at-slide-in-start` /
  `at-slide-in-end`. Left to right, every screen looks as before.
- **Operator console:** its navigation wraps on a narrow screen instead of running off the page.
- **One spelling: "email"** in every English text of the web, the phone, the emails and notifications, the website
  and the user guides (was a mix of "e-mail", "E-mail" and "email"; AUDIT B.107). Translations keep their own word.
- Reworded after the translators' review (AUDIT B.107): "View renamed to ..." (was the same text as "View saved"), the
  help form's reply-to field ("Your email address"), the not-deployable notice of bulk status changes, the import's
  seat-holder problem, "A credit note follows by email"; `plan.invoices.igst` uses `{amount}` like its siblings;
  straight apostrophes everywhere.
- Custom number fields are a text field with the decimal keyboard (they were `type="number"`, which follows the
  browser's language, not the person's regional format); the field builder's minimum and maximum too.
- **Settings > Organisation is tidier, and says what is the organisation's and what is a default** (a client asked
  why the time zone and the language appear both there and in each person's preferences): the same fields and API in
  four groups, **About** (name, country), **Region and time** ("applies to everyone in the organisation":
  organisation time zone, first day of the week, financial year), **Defaults for people** ("each person can change
  these for themselves in Account > Preferences": default language, default date and number format) and **Money**
  (currency of costs), in a two-column grid (one column on a phone) with one-line hints; the longer explanations
  (what the time zone decides, the reminders at about 08:00, the financial year, amounts never converted, who pays)
  are behind an "i" button per group with a link to the user guide. The set-up guide's first steps use the same
  labels and groups. Account > Preferences says at the top that its settings apply only to the person, with a link
  to Settings > Organisation for Administrators. All six languages; guide 28 has a new table "Organisation settings
  or your own preferences?" (guides 7, 12, 26 and 27 link to it).

### Fixed

What the Hindi, Spanish, French and German translators found after 0.8.1 (AUDIT B.107):

- **An amount typed with a decimal comma was multiplied by 100.** `parseMoney` (web) dropped every comma, so a German
  "289,00" was saved as 28,900. Typed amounts and decimal numbers now follow the person's regional format
  (`effective_locale`, `apps/web/src/lib/number-input.ts`; the phone's `src/lib/amount.ts` has the same rules): the
  locale's decimal separator and grouping (from `Intl.NumberFormat(locale).formatToParts`; Indian `1,23,456.78`,
  space groups in French, dot groups in German and Spanish), a plain dot decimal where it cannot be a group (`289.50`
  in German), and a separator followed by exactly three digits means what it means in the locale (`1.234` is 1,234 in
  German and has too many decimals in English). Input that contradicts the locale (`1,234.50` in German, `289,00` in
  US English) or cannot be told apart (`1.234` in French) is refused with "This can be read in two ways. Write it like
  1.234,50." instead of a guess. Every amount and decimal field uses it: the asset's purchase cost and residual value,
  a licence's cost, the cost of received stock, the repair dialogs, the operator's price list, refund amount and
  storage override, a model's residual percent and custom number fields. Amounts being edited are written in the
  locale ("1250,50"); placeholders and messages show an example in the locale's format. The phone's repair cost got
  the same fix.
- **Notifications filled their placeholders with English phrases** ("in 10 days", "0 of 5 seats are in use",
  "Expected back by ...", "5 left (minimum 5).", the overdue escalation, "3 months"): they are now texts of the
  notification catalogue with plural forms, written per recipient in their language, with numbers and dates in the
  recipient's regional format. The MFA mail's time is a placeholder of a whole sentence.
- Texts glued together in code are now whole sentences with placeholders: the dashboard's overdue holder and stock
  level, the command palette's theme entries, the Plan page's audit log line, the stock form's "create a category"
  link, the operator's price fields, the phone's "Signing in to {server}" and "Start a new stocktake".
- Missing plural forms (archiving a location in use, a loaner pool's inherited days, webhook log retention, the
  phone's stocktake results, decisions and "the missing asset"); the phone's unexpected-asset sheet shows the due date
  in the locale.
- Numbers written into texts are now placeholders filled from the real values: the GST rate, the INR auto-debit limit
  and the webhook log retention (shared defaults in `packages/schemas/src/server-defaults.ts`, which the API's
  settings default to), the largest storage override, the examples of amounts. India-only billing hints (a PIN code,
  a West Bengal example, an Indian phone number) show only for India. File sizes use `Intl` units in the reader's
  locale ("1,5 MB").
- The last English leftovers of that list (AUDIT B.108): notification bodies no longer say "day(s)", "label(s)",
  "item(s)" or "notification(s)" (plural forms for labels ready, days overdue, items still checked out, export rows,
  export retention days, failed webhook attempts and the daily digest); a support session's level and end time, file
  sizes ("150 kB", in the recipient's format, like the web) and the plan storage in the over-the-limit notice are
  written per recipient; the words for a missing value (a deleted file, an unknown borrower, "the end of the grace
  period") are catalogue texts. On the web, "From {date} your plan keeps the audit log for 3 months", "Audit log kept
  for 12 months" and the operator's usage lines are whole sentences with plural forms (the `plan.months` piece is
  gone); a plan refusal's size and limit follow the reader's regional format ("1,5 GB", "2.500"); the dashboard's
  "in stock" line has plural forms. Updated in Hindi, Spanish, French and German.
- Seen in the Arabic screenshots (AUDIT B.108): in a right-to-left page a cut-off English name lost its beginning
  ("…king station"); a cut-off value now takes its own direction and is cut at its end. An amount in US dollars read
  "$US 289.00" (`Intl`'s Arabic pattern puts `US$` after the number and the bidi algorithm moved the `$`): a currency
  symbol with letters is isolated left to right (web and website). On an Arabic invoice, an English address line put
  its house number at the end ("Park Street, Kolkata 700016 1"): a line without Arabic letters keeps its own order.

### Security

The independent security review of 2026-12-16 (data input and output; AUDIT B.109,
[security-review-2026-12.md](engineering/security-review-2026-12.md) section 6b):

- **Outbound requests have a total deadline** (connect, headers and the whole body): a server dripping its answer can
  no longer hold a webhook attempt or a Snipe-IT request (webhooks 10 s, Snipe-IT 30 s, `OUTBOUND_TIMEOUT_MS`). A
  webhook is POSTed with no database transaction open; a timed-out attempt counts as a failed attempt (backoff,
  auto-pause and the delivery log work as for any failure).
- **The Snipe-IT importer stages a bounded amount:** rows cut to the page size, answers of at most 8 MiB, at most the
  plan's import rows per kind of object, 1,000,000 records per run and, for all the organisation's unfinished runs
  together, its file storage or 512 MiB (`SNIPEIT_MAX_STAGED_RECORDS`, `SNIPEIT_MAX_STAGED_BYTES`); a run past a limit
  stops with a plain sentence (translated on the web); reading stops when a source sends the same page again.
- **The virus scan rejects what it cannot check to the end:** clamd runs with `AlertExceedsMax` and
  `AlertEncryptedArchive` (compose, CI; required on the Cloud server), so a file nested too deep or with too many parts
  is rejected instead of marked clean; the web says the file could not be checked to the end. **An Office or
  OpenDocument upload must be one** (its zip directory is read); a plain zip under such a name is refused.
- **An upload link works once:** the presigned S3 upload signs `If-None-Match: *`, so a file cannot be replaced after
  its virus scan (the bucket's CORS must allow the `if-none-match` header); the full data export leaves out (and lists
  in `manifest.json`, `files.changed`) a file whose stored object changed after its scan.
- **Photos lose their location and camera data (EXIF, GPS) by default** when the server processes them (the
  orientation is applied); Settings > Organisation > Files and photos turns it off for organisations that need the
  originals. The website says so.
- The address check of webhooks and the importer also refuses the IPv4-compatible and IPv4-translated IPv6 forms
  (`::/96`, `::ffff:0:0:0/96`). `pnpm audit --prod`: 5 moderate advisories in the phone's build tooling, not
  reachable, not changed (majors outside their parents' ranges; see the review).
The independent security review of authentication and sessions of 2026-12-16 (AUDIT B.110; section 6b of
[engineering/security-review-2026-12.md](engineering/security-review-2026-12.md)):

- **High: two-step verification could be bypassed after enrolment.** In an organisation that requires it, somebody
  with a person's password could sign in on a browser and a phone (limited to the setup) and keep them; once the real
  person set up two-step verification, those sign-ins became full ones (the phone for up to 90 days). Now a sign-in
  that never passed the second factor is refused while the login has one, and turning it on signs the person out
  everywhere else.
- **Lockouts held against parallel attempts.** Wrong passwords and codes sent at the same moment were all checked
  before any was counted; now each attempt is counted before it is checked, so no burst gets more tries than the limit
  (sign-in, second factor, switch of organisation, account deletion, re-authentication, operator sign-in).
- **A disabled login stays disabled** when its person cancels their own account deletion; the Administrators are
  notified of the cancellation.
- **Operator console:** a stranger who knows an operator's email can no longer lock the operator out (counted per
  address, like the tenant sign-in); organisations see a support operator's name, not their email address (the API's
  `support.operator_email` is deprecated and always the team's support address).
- **One Free organisation per person** holds against parallel "Create organisation" calls, and `name+tag@` addresses
  count as the same mailbox for that rule (not for signing in).
- **Invalid API keys, cookies and phone tokens** from one address are throttled (`429` over
  `AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE`, 120) and logged once a minute with a count instead of once each.
- **Setting up two-step verification when the organisation requires it asks for the password again**; its email says
  what to do if it was not you.
- **Two-step verification "for Administrators" covers site Administrators** (an Administrator role at a location),
  who could sign in with a password only (tenant-isolation review of the same day).
- The local static servers: no open redirect through `--redirect-slash`; the website's server sends the security
  headers (anti-framing, nosniff, HSTS over HTTPS), documented for the production edge (ADR 0002).

The independent security review of 2026-12-16, tenant isolation and authorisation (AUDIT B.111,
[security-review-2026-12.md](engineering/security-review-2026-12.md) section 6d):

- **A location administrator no longer receives organisation-only notifications** (Medium). An Administrator limited
  to a site was told about paused webhooks (with the endpoint's full address, which can contain the receiver's
  token), deleted accounts, the plan's payment, retention and storage notices and support sessions, in the bell and by
  e-mail. The recipients are now decided as authorisation decides them: an organisation-only permission is held only
  through an organisation-wide role, and news about anything that is not at a site goes to organisation-wide users
  (and to the person it personally concerns) only, also when an administrator re-addresses a type to roles. The
  "Webhook paused" notification names the receiving server only.
- **An API key or the phone app can no longer grant or revoke support access** (Low): `POST` and `DELETE
  /v1/settings/support-access` answer `403` unless the Administrator is signed in to the web app (documented in the
  contract).
- **`operator:reset` ends the operator's support sessions too** (Low), and a support session works only while the
  operator who started it is active (migration 0850: the sign-in role reads the id and status of an operator account,
  nothing else of it).

## 0.8.1 - 2026-12-15 - Four languages, the website's live prices, payments security fixes

Step 2 of the international plan (plan decision 37): Hindi, Spanish, French and German.

### Added

- **Spanish (beta)** (step 2 of plan decision 37): a first draft of every text in neutral international Spanish
  ("usted"), following the glossary `docs/translations/glossary-es.md`: the web (`apps/web/src/i18n/locales/es.json`,
  5,932 texts with the Spanish plural forms), the e-mails, the notifications and the invoice and credit note PDFs
  (`apps/api/src/{mail,notifications,billing}/locales/es.json`, 107 + 45 + 27 texts), and the phone
  (`apps/mobile/src/i18n/messages/es.ts`, 1,175 texts). The iPhone's permission texts (camera, photo library) are in
  Spanish through Expo's `locales` (`apps/mobile/locales/es.json`). Customers see Spanish once the operator switches it
  on (console > Languages, "Español (beta)"); until a native speaker has reviewed it, it stays marked beta.
- **French (fr), a first draft shown as beta** (step 2 of the international plan, plan decision 37): the web app
  (`apps/web/src/i18n/locales/fr.json`), the e-mails, the notifications and the invoice and credit note PDFs
  (`apps/api/src/{mail,notifications,billing}/locales/fr.json`, registered in their catalogues), the phone's texts
  (`apps/mobile/src/i18n/messages/fr.ts`, with its test) and the iOS permission texts (`apps/mobile/locales/fr.json`
  via `expo.locales`). Standard French, vous form, French typography; the terms are in
  [translations/glossary-fr.md](translations/glossary-fr.md). Nothing changes for customers until the operator offers
  French (console > Languages, beta ticked).
- **Hindi (beta)** (step 2 of the international plan, plan decision 37): a first draft of every text in Hindi, to be
  reviewed by a native speaker: the web app (`apps/web/src/i18n/locales/hi.json`, 5,786 texts), the e-mails (107),
  the notifications (45), the GST invoice and credit note (27) and the phone app (`apps/mobile/src/i18n/messages/hi.ts`,
  1,175), plus the iPhone's camera and photo permission texts (`apps/mobile/locales/hi.json`). Polite आप form, the
  English IT words Indian software keeps (QR, API, CSV, GST, UPI, PDF), one glossary of about 110 terms for all of them
  ([translations/glossary-hi.md](translations/glossary-hi.md)). Nothing changes until the operator offers Hindi in
  **Languages** (as beta). The Hindi invoice PDF embeds the Devanagari font (below).
- **German (beta)**, step 2 of the international plan (plan decision 37): a careful machine draft of every text of
  the web app (`apps/web/src/i18n/locales/de.json`), the e-mails, the notifications and the invoice and credit note
  PDF (`apps/api/src/{mail,notifications,billing}/locales/de.json`, registered in `CATALOGUES` /
  `INVOICE_CATALOGUES`) and the phone app (`apps/mobile/src/i18n/messages/de.ts`). Formal "Sie", standard German with
  ß; the terms are in [translations/glossary-de.md](translations/glossary-de.md). Nothing changes for customers until
  the operator offers German (console, **Languages**); it shows as "Deutsch (beta)" until a native speaker has
  reviewed it.
- The phone's native permission texts (camera, photo library) in German, through Expo's `locales` in `app.json`
  (`apps/mobile/locales/de.json`, `CFBundleAllowMixedLocalizations`): they take effect with the next store build.

- **The public website in Hindi, Spanish, French and German** (AUDIT B.102): every page (home, features, pricing,
  security, help, contact, privacy, terms, delete account) at `/hi/`, `/es/`, `/fr/` and `/de/`, English stays at `/`.
  Each page has its `<html lang>`, `hreflang` alternates (and `x-default`) and is in the sitemap in every language; a
  language menu in the header (a list on the phone menu and in the footer) opens the same page in another language. A
  note on the translated pages says they are machine translations being reviewed, with a link to the English page.
  The legal drafts are translated and keep their draft banner. The help guides stay in English (their list is
  translated and says so). Prices stay in rupees before GST, as before, in each language's number format.
- **The website shows the prices the app charges, in the visitor's currency** (ED-88 amendment, AUDIT B.105): the
  pricing page and the home page's plans read the operator's price list (console > **Prices**) through the new public
  `GET /v1/public/prices` instead of the website's own rupee prices (before: the app charged ₹3,491, the site said
  ₹3,499). The currency is the one the visitor's country pays in at checkout (the region of the browser language:
  India INR, the euro countries EUR ...; INR while a currency has no price), with a **Currency** switcher remembered in
  the browser; "+ GST" only for rupees, "local taxes are added at checkout" for the others; numbers in the page
  language's format. A price change in the console reaches the website within 5 minutes. When the API cannot be
  reached the page keeps the build-time rupee prices (`PRICES_INR`). New settings: `SITE_URL` (API, the website's
  origin for CORS) and `NEXT_PUBLIC_SITE_API_URL` (website, default the app's URL).
- **Invoices and credit notes print Hindi** (AUDIT B.102): the PDFs embed Noto Sans and Noto Sans Devanagari instead
  of the standard PDF fonts, so a Hindi invoice prints its text, and a customer name in Devanagari, Greek, Cyrillic or
  with accents prints as written (before: `?` for anything outside Latin-1).

### Changed

- **Phone:** the app's language is the server's (`effective_language` of `Me`, only a language the operator switched
  on), else English; the phone's own language no longer picks the texts (signed out: English), only the regional
  format.


- The site's English texts moved into a message catalogue (`apps/site/src/i18n/messages/en.ts`) checked by the
  translation CI check (new set `site`). English pages look as before; on a phone narrower than 420 px the header shows
  the logo without the product name so a longer "Start free" fits.
- **GST is decided by the payment, not by the billing country typed** (founder decision 2026-12-15, ED-85 note, AUDIT
  B.103): an Indian card or UPI always pays GST (IGST unless the billing details' GST state is ours); a card issued
  outside India (as Razorpay, Cashfree or PayU report it) is an export: a payment in rupees is taken with GST and the
  GST part is refunded at once with a credit note; the renewals on that card are charged without GST. Guide 21, "GST
  and payments from outside India".
- **Account > Preferences** (web): a person's own **Language and regional format** and **Time zone** moved from
  Account > Security to a new page, Account > Preferences (user menu > **Preferences**, the command palette's
  "Account preferences"), language first; they work as before. Security keeps two-step verification, the signed-in
  devices and Delete my account; an old link to Security's time zone or language section opens Preferences. The first
  choice of the date and number format is shorter and reads in full on a phone too: "Organisation: English (US)"
  (the format's short name) instead of "Same as the organisation (English (United States))". Texts in Hindi, Spanish,
  French and German; guides 7, 26 and 28.

### Security

- **Payments security review of 2026-12-15** (AUDIT B.103, migration 0840, expand-only):
  - **Critical:** a paid sign-up or "Create an organisation" that the sweep of unfinished sign-ups had abandoned and
    refunded could still create a paid organisation with its old checkout id. Refused now; the creation claims the
    payment before anything is created, so the sweep and a creation exclude each other.
  - Unsigned webhook bodies (PayU's refund notices) are no longer stored; the public payment URLs are limited per
    address (`BILLING_PUBLIC_MAX_PER_IP`, 3,000 in 15 minutes, `429`).
  - Cancel close to the renewal date: a renewal debit already under way is stopped where the provider allows it,
    otherwise refunded in full with a credit note when it comes; the plan page says which (`renewal_debit`).
  - A payment made through a superseded order (another provider, a checkout opened again) is matched; the same payment
    paid twice is refunded, never lost.
  - A late mandate event never makes a cancelled mandate active again (Razorpay's token state is asked).
  - Changing a payment provider's mode (test or live) needs the authenticator code and disables it until tested.
  - Unpaid checkouts expire after 24 hours (`BILLING_CHECKOUT_EXPIRY_HOURS`); a payment arriving later is refunded.
  - Razorpay: only `captured` counts as paid. A "paid" without the amount is refused. Provider error messages no longer
    reach customers.

### Fixed

- Three API end-to-end tests that failed now and then (AUDIT B.104), all in the tests, none in the product: the
  Idempotency-Key tests order their concurrent requests with a gate instead of sleeps and run with the production lock
  wait (3 s); the payment suites each route a country of their own (the refund test and the Razorpay suite both used
  XR) and change the shared routing rules under one lock; the TOTP replay test replays the very code it used (it
  recomputed the code, which after a 30-second boundary is the next, unused one). A replayed authenticator code is
  refused across a step boundary, as before. Two timing tests of the sign-in found on the way
  compare paired or warmed-up samples.

---

## 0.8.0 - 2026-12-15 - International foundations

### Added

- **The organisation's country, first day of the week and financial year** (plan decision 37, ED-86, AUDIT B.100):
  Settings > Organisation and the set-up guide's first step ask where the organisation is (a searchable list of every
  country, named in the reader's language). Choosing a country proposes its usual first day of the week (Unicode CLDR:
  Sunday in India, the US, Canada, Japan ...; Saturday in much of the Middle East; else Monday), its financial year
  (April in India, the UK and Japan; July in Australia; January in most countries) and its currency; nothing is saved
  until the administrator saves. A new organisation starts in the creating browser's country (its languages, else
  `Accept-Language`, else India) with those defaults, including the currency (before: always USD). Existing
  organisations take the country of their billing details, else India; their weeks keep starting on Monday.
- **What they change:** the weeks of the Reports overview start on the organisation's day; Reports has **This
  financial year** and **Last financial year**; an asset's book value and the Depreciation report show **Depreciated
  this financial year** (an optional column with its total). Stored data never changes. The phone shows the country
  next to the organisation's name on Me.
- **Billing details for any country** (ED-86): the payer's country (it can differ from the organisation's), the
  address in that country's shape (the state, province or prefecture from a list in the US, Canada, Australia, Brazil,
  Mexico and Japan; the postal code with the country's word, required and checked where its format is known), any
  script, and an optional tax ID with its kind (EU VAT, UK VAT, ABN, Canadian GST/HST, Swiss, Norwegian, Singapore,
  UAE and Saudi numbers, US EIN, or other). **India is unchanged** (GST state, GSTIN, our GST invoice); outside India
  the invoice stays an export of services (no GST).
- **Operator console:** each organisation's country and paying country (a column), and filters for both (`none`: no
  billing details yet).
- Migration 0815 (expand-only): `app.tenant` `country`, `first_day_of_week`, `financial_year_start_month`;
  `identity.billing_profile` `region`, `tax_id_type`, `tax_id`; `identity.tenant_overview.country`; a column grant of
  the billing details' `country` to the operator role; `app.tenant_financial_year_start()` and
  `app.straight_line_value()`. A user guide: [27 Your organisation's country, week and financial year](guides/27-country-week-and-financial-year.md).
- **Prices per currency in the operator console** (plan decision 37, ED-88, AUDIT B.99): the plan prices move from the
  code into a price list per plan, billing period and currency (before tax), on the console's new **Prices** page.
  Adding a currency or changing an amount asks for the authenticator code again and is audited. A price increase
  reaches existing subscriptions only for renewals 30 days after a notice e-mail; a decrease at the next renewal. The
  customer pays in the currency of the paying country (India INR, the euro countries EUR, the United Kingdom GBP,
  everyone else USD, or the operator's exception); until a currency has prices, its customers pay in INR as before. A
  plan without a price in the customer's currency says "Not available in your currency". Seeded with today's INR
  prices: nothing changes for existing customers. Migration 0798.
- **The customer chooses the payment provider** (ED-88): where the operator offers more than one provider for a
  country and currency, Settings > Plan and billing, Approve your renewal / Pay now, the paid sign-up and Create an
  organisation list them (name, the ways each takes) with the operator's preferred one chosen already; with one there is
  nothing to choose. Card or UPI AutoPay and the mobile number follow the chosen provider. API (additive):
  `payment_providers`, `currency` and `provider_id`; three operator operations for the price list.

- **Language and regional format** (ED-87, plan decision 37, AUDIT B.101, guide 28): the organisation's default
  **Language** and **Date and number format** (a regional format such as English (India), English (United States) or
  German (Germany), each shown with a sample) in Settings > Organisation and the set-up guide; each person's own on
  Account > Security, "Same as the organisation" by default. New organisations start on the creating browser's
  language and format; existing ones on English and English (India). Every change is audited. Everything is still in
  English: the languages (Hindi, Spanish, French, German, Arabic) are switched on by the operator when their
  translations are ready, without a release. Migration 0830.
- **Languages in the operator console**: the six languages, **Offer** to switch one on for every customer, **Beta**
  while it is not reviewed (audited). Only English is on.
- **The web's languages**: texts come from the catalogue of the person's language (English for anything missing,
  loaded on demand), the page says its language (`<html lang>`, `dir="rtl"` for Arabic), and every date and number is
  written in the person's regional format. The sign-in and sign-up pages have a language list that starts on the
  browser's language and is remembered in the browser.
- **Imports read other regions' dates and numbers**: the date order (15.12.2026, 15/12/2026, 12/15/2026, 2026-12-15)
  and the decimal sign of a new import start from the organisation's format, and a preview shows how the first values
  of the file are read, with the month written out. An ambiguous 03/04 is never guessed.
- **CSV exports in your format**: **Dates and numbers** in the export dialog writes the organisation's format
  (15.12.2026, 1234,50, `;` between the columns where the decimal sign is a comma) or the machine format (ISO). The
  full data export stays ISO and UTC.
- **A CI check of translations** (`scripts/ci/i18n-check.mjs`): a translation file that misses a key, has an extra
  one, or breaks placeholders or plural forms fails the build. The translator's guide is
  `docs/engineering/translations.md`.

### Changed

- **The routing rules are the availability list** (ED-88, amends ED-85): every enabled provider whose rule matches is
  offered, in the rules' order; the first is the one the rules chose before, so it stays preselected. The warnings on
  the Payment providers page follow the new meaning. Renewals and refunds stay with the provider that holds the saved
  payment method; paying Approve your renewal through another provider moves the subscription there.
- E-mails (invitations, password reset, two-step verification, sign-in alerts, account deletion, notifications and the
  daily summary, Contact support, sign-up confirmation, billing mails) and the GST invoice and credit note PDFs take the
  recipient's language (their own, else the organisation's, else English) and write dates and amounts in their regional
  format (for example "15 Dec 2026, 23:30 (Asia/Kolkata)" in English (India), "15.12.2026, 23:30" in German
  (Germany)). The texts of the billing mails and the invoice PDF moved into catalogues; the words are unchanged.
- Sizes, currency names and lists of currencies on the web follow the person's language and format (they were always
  English).
- **The phone app's texts are in message files** (plan decision 37, step 1 part D, AUDIT B.98): an i18n system in
  `apps/mobile/src/i18n` with the web's design (dotted keys, `{name}` placeholders, plural forms by `count`, English
  for a missing text, `Intl` formatting in the effective locale and time zone; `useI18n()` and `dir` for right to
  left later), about 1,175 English texts in 17 area files, no words left in the screens. The language and regional
  format come from `effective_language` / `effective_locale` of `Me` when the server sends them (the adapter
  feature-detects them), else from the phone, else English. English stays the only language; adding one is a
  translation file and a switch ([engineering/translations-mobile.md](engineering/translations-mobile.md)).
- **Dates and numbers on the phone follow the phone's region**: a day reads `18 Dec 2026` in English (India) and the
  United Kingdom as before, `Dec 18, 2026` on a phone set to English (United States); large Home counts use the
  locale's grouping (`12,34,567` in India). Times stay on the 24-hour clock.
- `pnpm --filter @assettracker/mobile lint` also runs `scripts/check-i18n.mjs`: CI fails on words written in the
  phone's code or a text key the English catalogue lacks.
- Outside India the billing details now need the state (from the list) and the postal code where the payer's country
  has them, and check their format (`422` at `/region` or `/postal_code`). India's rules did not change.
- `cli tenant:create` takes `--country` (default IN); without `--currency`, the country's currency.

### Fixed

- The Home total said "1 assets in your scope" for a single asset; it now says "1 asset in your scope".

---


## 0.7.2 - 2026-12-15 - Payment follow-ups: sign-up mobile number, refunds, routing warnings

### Added

- **The mobile number on paid sign-ups** (ED-85 phase 2, AUDIT B.97): the paid sign-up and Create an organisation ask
  for the payer's mobile number (with the country code, and why) whenever the payment provider needs it: Cashfree and
  PayU always, Razorpay for a card. It is kept with the new organisation's subscription for its renewals and approvals
  and shown in Billing details until they hold their own. Settings > Plan and billing says when the provider needs a
  number and none is on file. API: `phone_required` on the sign-up step and `GET /v1/plan`.
- **Refund... in the operator console** (AUDIT B.97): **Payments...** in an organisation's Actions menu lists its paid
  payments with what was refunded; **Refund...** gives back all or part of one through the provider that took it,
  with a reason and the authenticator code again. The customer gets a GST credit note (CN/...; the GST of a partial
  refund in proportion) by email and in their invoices. A refund never runs twice and never exceeds what was paid; its
  state follows the provider. The plan is not changed by a refund. Migration 0795.
- **Routing rule warnings** on the operator's Payment providers page: a rule that is never used (an earlier rule
  takes everything it would), a rule naming a disabled provider, a currency without prices, and INR not or only
  partly covered (checkouts would be refused). Warnings only: Save still works.

### Fixed

- The API e2e tests (conformance and support isolation) failed on 0.7.1 because the contract's reader expected a 2xx
  on every operation, and PayU's way back (`POST /v1/billing/checkout-return/{checkoutId}`) answers only `303`: a
  redirect-only operation now succeeds with its 3xx (AUDIT B.96). Tests only; the API is unchanged.

## 0.7.1 - 2026-12-14 - Cashfree and PayU, card or UPI AutoPay

### Added

- **Cashfree** as a payment provider (ED-85 phase 2): the operator adds it in **Payment providers** (Account test or
  live, the app id, the secret key, the authenticator code), tests it, routes checkouts to it and enables it. It goes
  through Cashfree **Subscriptions with an ON_DEMAND plan**: Cashfree holds the saved card or UPI AutoPay mandate and
  runs no schedule; the authorisation takes the first payment at once and our scheduler raises every renewal charge
  (two days ahead; Cashfree sends the pre-debit notice). Above INR 15,000 the customer approves the renewal as before.
  The payment is verified on the server by fetching it from Cashfree (its checkout gives the page no signed answer);
  webhooks are checked by their signature (the secret key) and timestamp (5 minutes).
- The checkout page opens Cashfree's hosted page in a new tab (`cashfree.js` from sdk.cashfree.com) with a small
  "Complete the payment at Cashfree" dialog (**I have paid**, **Cancel**, **Open the payment page again**).
- `apps/api/scripts/cashfree-live-test.mjs`: an opt-in check against Cashfree's sandbox (keys from environment
  variables only).
- **PayU** as a payment provider (ED-85 phase 2): in the operator console's **Payment providers**, Add provider >
  PayU with the merchant key, the salt (encrypted) and the mode (test or live). Customers routed to PayU go to
  **PayU's payment page** and come back to Settings > Plan and billing (a paid sign-up or a new organisation to its
  own return page); the payment is checked with PayU before anything changes. The first payment also sets up a card
  standing instruction or UPI AutoPay; renewals: our pre-debit notification through PayU, then the debit about 48 hours
  before the renewal date (the scheduler asks a PayU renewal earlier by PayU's 48-hour notice); above INR 15,000
  the customer approves as before. Webhooks, refunds and the cancel of a mandate through
  PayU. An opt-in live check against PayU's test environment (`apps/api/scripts/payu-live-test.mjs`).
- API: `POST /v1/billing/checkout-return/{checkoutId}` (public: PayU's page posts the browser back; `303` to the web
  app); `ProviderCheckout.form` (the hosted checkout's page and fields); the provider webhook also takes PayU's form
  posts (361 operations in all).

### Changed

- The edge's `form-action` allows `https://sandbox.cashfree.com` and `https://api.cashfree.com` (cashfree.js posts its
  checkout form there) and `https://*.payu.in` (PayU's hosted checkout form; CloudFront and Caddy copies).
- Renewals: a provider that needs its own pre-debit notice before the debit (PayU, 48 hours) is asked that much
  earlier, so its debit still lands about two days before the renewal date.
- A checkout through Cashfree without a mobile number answers `422 validation` on `/phone` (Cashfree requires one);
  approving a renewal uses the number of the first checkout when the billing details hold none.
- "The payment page could not be loaded" names `sdk.cashfree.com` as well.
- Operator console, **Organisations**: the status badge sits at the right edge of the name cell, so the badges line
  up whatever the name's length; Support access shows the level as the badge with "until ..." under it, and **None**
  when there is no grant; a contract's end under the plan reads "Ends ...". The table fits a 1280-pixel screen
  without scrolling sideways (founder 2026-12-14).

### Fixed

- **UPI AutoPay could not be chosen** when Razorpay takes the first payment by "Card or UPI" (found by the founder in
  Razorpay test mode on 0.7.0): a recurring order without a method makes Razorpay Checkout offer cards only, and one
  order cannot offer both. Now the customer chooses **Pay by card** (the card is saved for the renewals; needs the
  mobile number in Billing details) or **UPI AutoPay** (renewals approved in the UPI app) before the payment page, in
  Settings > Plan and billing, **Approve your renewal** / **Pay now** and the paid sign-up and Create an
  organisation (which ask for the mobile number when card is chosen), and the order is created with that method. A
  provider restricted to one method asks nothing, as before. API (additive): `method` on the checkout-starting
  operations, `payment_methods` on the plan, the card subscription and the sign-up step; a method the provider does not
  take or a card without a mobile number is `422` before anything is recorded (AUDIT B.95).

### Upgrade notes

- No migration.

---

## 0.7.0 - 2026-12-14 - Several payment providers, our own renewals and GST invoices

Founder decision 2026-12-14 (plan decision 36, ED-85): payment providers only receive payments; plans, prices,
subscriptions, renewals and invoices are ours. A bigger change than a 0.6.x step, so released as **0.7.0**.

### Added

- **Operator console > Payment providers**: add a provider (Razorpay now; Stripe, Cashfree and PayU "Coming soon"; a
  fake one on test stacks) with its keys and your authenticator code again; the keys are encrypted and shown only by
  their last 4 characters; test the connection, enable, disable, change keys, remove (refused while in use, with the
  counts), copy the provider's webhook URL; **routing rules** (per currency and country; the customer sees one
  checkout). Every change in the operator audit log. The Plan dialog shows which provider an organisation pays through.
- **Our subscriptions and renewals**: the first payment also sets up a saved payment method (card e-mandate or UPI
  AutoPay); the hourly scheduler asks for each renewal 48 hours ahead (the bank or UPI app notifies the payer at least
  24 hours before the debit, RBI); renewals above INR 15,000 (yearly plans) are approved by the customer ("Approve your
  renewal", 7 days ahead); failed charges are tried again, then 7 days of grace, then the Free limits.
- **GST tax invoices** for every payment (CGST + SGST in the supplier's state, IGST in another, none outside India),
  numbered consecutively per financial year (`AT/2627/00001`), PDF in Settings > Plan and billing > Invoices and by
  email; **credit notes** for refunds; **Billing details** (legal name, address, GST state, GSTIN, invoice email,
  mobile number).
- API: `POST /v1/plan/subscription/approve-renewal`, `GET`/`PUT /v1/plan/billing-details`,
  `GET /v1/plan/invoices/{id}/pdf`, `POST /v1/billing/webhooks/{providerId}`, ten operator operations (360 in all);
  problem codes `provider-in-use`, `provider-not-available`.

### Changed

- **Razorpay through recurring payments**: orders with a mandate token and subsequent recurring payments; Razorpay
  Subscriptions and Plans are no longer used. Prices come from our catalogue (plan decision 34). Refunds of unfinished
  paid sign-ups go through the provider that took the payment, with a credit note.
- The `RAZORPAY_*` keys are no longer read by the api (development: `cli billing:provider-import-env`);
  `RAZORPAY_PLAN_*` and `cli billing:razorpay-sync-plans` are removed. `PAYMENT_PROVIDER` is only a switch.
- Deprecated (removal not before 2027-06-14): `ProviderCheckout.subscription_id`, `CardSubscription.update_payment_url`,
  the `razorpay_subscription_id` request members, `POST /v1/billing/razorpay/webhook`.

### Upgrade notes

- Migrations 0780, 0790 (expand-only). Then add the Razorpay provider in the operator console (or
  `cli billing:provider-import-env` on a development stack), set its webhook URL on the Razorpay dashboard, test and
  enable it. Set `BILLING_SUPPLIER_*` before issuing invoices in production. Cancel the 0.6.x test-mode Razorpay
  subscriptions on the test dashboard (no live ones exist).

## 0.6.9 - 2026-12-14 - Time zones, faster imports and reports

### Added

- **User guide 26, Time zones** (founder 2026-12-14): the organisation's time zone and your own in one place, with
  examples (a loan due in India, a colleague in New York) and common questions; notes on time zones added to guides 11
  (stocktake), 13 (data export: UTC), 17 (audit log) and 20 (API); guide 26 on the app's Help page and the website.

- **The organisation's time zone** (M6-TOPS-07, ED-84; AUDIT B.91). Settings > Organisation and the first step of the
  set-up guide have a **Time zone** (a searchable list, each zone with its UTC offset, such as "(UTC+05:30)
  Asia/Kolkata"); Administrators change it, audited with the other organisation settings. Every organisation that
  existed before starts on **Asia/Kolkata**; a new one (sign-up, Create an organisation in the app, the operator's
  Create organisation) takes the creating browser's zone, else Asia/Kolkata.
- **A person's own time zone.** Account > Security (web) and the Me tab (phone) have **Time zone**: "Same as the
  organisation (Asia/Kolkata)" or a zone. The web and the phone show every time in it, and the mails to the person
  (an invitation's expiry, two-step verification switched on, account deletion) write times in it with the zone named.
- **`PATCH /v1/auth/me`** (`updateMe`): the signed-in person's own preferences (`timezone`; a browser session or the
  phone app only); `GET /v1/auth/me` returns `tenant.time_zone` and `effective_time_zone`. 345 operations.
- **Migration 0740** (expand-only): `app.tenant.time_zone` (default `Asia/Kolkata`), the functions
  `app.tenant_today()` and `app.tenant_time_zone()`, the ledger table `app.daily_job_run`, and the depreciation view
  re-created to count months up to the organisation's today.

### Changed

- **The organisation's day follows its time zone** (was UTC, ED-21): "today", overdue and due today (custody, loans,
  the loan desk and dashboard, the Home counts and trend), the "must not be in the past" checks and defaults of due
  dates, licence and warranty expiry, stocktake rows, the standard reports, the dashboard widgets, the Reports overview
  (days, weeks and months) and the report date filters. In India a loan due on the 11th now becomes overdue at
  midnight India time, not at 05:30. Dates without a time (due dates, warranty ends, purchase dates) never shift.
- **Daily mails at about 08:00 in the organisation's zone:** loan alerts, licence and warranty alerts, the daily
  digest and the plan limits notices are scheduled every hour and run once per organisation and local day, from 08:00
  there (a missed hour is caught up the same day; never twice).
- **Exports:** CSV files write times with the organisation's offset (`2026-12-11T23:30:00.000+05:30`, was
  `...18:00:00.000Z`, the same instant); XLSX files show the organisation's local time; the file name's date is the
  organisation's day. The full data export keeps UTC.
- **API:** `ReportOverview.time_zone` is the organisation's IANA zone (a string; it was always `UTC`);
  `OrganisationSettings` has `time_zone` (optional in the `PUT`); the sign-up, Create an organisation and operator
  create bodies take an optional `time_zone`; a user's `timezone` must be a known zone (`422`). See the
  [API changelog](developers/changelog.md).
- **Erasing a person clears their Contact support messages** (founder 2026-12-11; ED-62, ED-80 and ED-83 amendments;
  AUDIT B.90). `person:erase` and the erasure 7 days after **Delete my account** (the same code) keep each of the
  person's messages in `app.support_request` (reference, subject, app version, time, organisation, and the login,
  now "Erased person") but replace the text by **`[Message erased]`** and empty the user agent; the operator console's
  copies are deleted as before. A second run changes nothing. The operator audit row `operator.person.erased` counts
  the cleared rows (`detail.cleared`); the CLI's result has `cleared`. The full data export (`support_requests`)
  shows the marker. Guides 23 and 25, the web's and the website's Delete account texts say so.
- **Migration 0720** (expand-only): `app_retention` may UPDATE the columns `message` and `user_agent` of
  `app.support_request` (column grant; the role audit checks it). No contract change.

### Fixed

- **Big imports are fast again** (AUDIT B.92). Since the plan limits (0.6.1) every asset an import created counted the
  organisation's active assets once more, so a commit slowed down with every row (a 1,000-row step of a 50,000-asset
  organisation took over 30 s and failed in the nightly performance run). The plan's asset limit is now counted once
  per batch of rows; near the limit each row still checks itself as before, and an import still never goes over the
  plan. Receiving units and cloning an asset count once too. What an import does is unchanged.
- **The Reports overview of a person limited to some places is about twice as fast** (AUDIT B.92): the check-out,
  return, repair and licence seat series read the assets of those places through an index instead of reading every
  asset of the organisation (p95 664 ms -> 180 ms on 50,000 assets in the nightly suite).
- **The depreciation report with its total** reads the organisation's assets twice instead of three times (the row
  count comes from the totals it computes anyway).
- **Migration 0760** (expand-only, built concurrently): the index `asset_scope_location_idx` on assets by place
  (archived ones included). No contract change.
- **Nightly performance run green again:** the two 100,000-row import suites run one at a time after the other suites
  (same budgets), the import suite's sampler no longer outlives a failed step, and the registry sort check waits until
  Postgres can use its index-only scan.

## 0.6.8 - 2026-12-11 - Contact support emails fixed, Support requests, guide links

### Added

- **Operator console: Support requests** (M6-TOPS-06 follow-up, ED-58 and ED-83 amendments of 2026-12-11; AUDIT B.89).
  A new page between Sign-ups and Audit log lists the Contact support messages of every organisation, newest first:
  the reference, when it was received, the organisation (a link to its row in Organisations), the person (name, email,
  roles), the subject and the start of the message; a drawer shows the whole message, the app version and the browser,
  with **Reply by email** and **Only this organisation**. Filters (organisation, subject, received from / to) are kept
  in the address; 25 a page, **Load more**. Read only, not written to the operator audit log (no console list is).
- **`GET /v1/operator/support-requests`** (`listOperatorSupportRequests`, tag Operator; contract block
  `[OPS-SUPPORT-REQUESTS]`, 344 operations): filters `organisation_id`, `category` (comma list), `from` / `to` (UTC
  days, inclusive), cursor bound to the filters; `401` without an operator session.
- **Migration 0700** (expand-only): `identity.support_request_lookup`, the control-plane copy of each Contact support
  message that the console reads (it still reads no tenant table). Written by the api with each message on the sign-in
  pool (`app_identity` INSERT only, last inside the tenant transaction), read by `app_operator` (SELECT only), deleted
  with the organisation and with a person's erasure (`app_retention`); the messages stored before it are backfilled.
- **Help links the guides to the public website** (ED-83 amendment). The web's Help page lists every customer guide
  (24), each a link to `${NEXT_PUBLIC_SITE_URL}/help/<slug>/` in a new tab ("(opens in a new tab)" for screen
  readers), and **All guides on the website**. New web build setting **`NEXT_PUBLIC_SITE_URL`** (default
  `http://localhost:3005`; set it for the production export). The list is `GUIDES` in `@assettracker/schemas`; a test
  fails when a guide in docs/guides has no entry. The phone app's Help and support has a **Guides** row (the website's
  `/help/`; `CLOUD_SITE_URL`, or `EXPO_PUBLIC_SITE_URL` in development). The website's Contact page has **Open Help and
  support in the app** and its Help page links there (`${appUrl}/help`).

### Changed

- **SAML single sign-on says "(coming soon)"** on every plan line that names it (ED-77 amendment): the API catalogue's
  `includes`, the plan cards of Settings > Plan and billing, and the public pricing page, which now shows the API's
  lines word for word. The operator's Plan dialog keeps the "SAML single sign-on add-on" checkbox and adds "Not built
  yet: the add-on is recorded for the contract." Guide 21 marks it.

### Fixed

- **Contact support messages were not mailed by the worker.** The outbox subscriber read the organisation's slug on the
  sign-in pool, which only the api role has, so in the worker every message's two emails failed until dead-lettered.
  It reads the directory with the runtime role now (ED-83 amendment).

## 0.6.7 - 2026-12-11 - Help and support, the public website, the operator console

### Added

- **Public website `apps/site`** (M6-GTM-01, F-25; founder 2026-12-11). A new Next.js 16 static export with the app's
  design tokens (teal, light and dark, System / Light / Dark toggle): Home (who it is for, twelve feature areas, how it
  works in three steps, plans teaser, questions, Start free / Sign in into the app), Features, Pricing (Free / Starter /
  Pro / Enterprise with the API plan table's limits and the provisional prices of plan decision 34, Monthly / Yearly,
  "+ GST", Enterprise "Contact us"), Security and privacy (only what is built, planned items marked "Being prepared",
  no certifications claimed), Help (the 23 customer guides of `docs/guides` rendered at build time, screenshots
  included; the Expo Go test guide is left out), Privacy policy and Terms of service as **DRAFT FOR THE LAWYER** pages
  (DPDP-aware structure with placeholders), the public **Delete your account** page (the store listing link; text from
  the app's `deleteAccountInfo`), Contact, 404, `sitemap.xml`, `robots.txt`, canonical URLs, Open Graph tags and a
  placeholder mark. **The product name, domain, app URL, support email, company and address are settings**
  (`apps/site/site.config.ts`, or `NEXT_PUBLIC_SITE_*` at build time), so naming the product (possibly "Trackrova") changes
  one file. `pnpm --filter @assettracker/site dev` (port 3005) or `build` then `serve`. Tests: vitest (settings, plan
  limits against `apps/api/src/control-plane/plans.ts`, prices against decision 34, delete-account text against the web
  app, guide rendering, no brand fact outside the settings) and a Playwright suite (every page light and dark with axe,
  390 px, links, pricing, help, sitemap); CI job `site-e2e` (optional).
- **Help and support** (M6-TOPS-06, ED-83, founder decision 2026-12-11; AUDIT B.85; user guide
  [25](guides/25-get-help.md)). Web: **Help and support** in the user menu (and the command palette) opens `/help`:
  **Contact support** (Question / Something is not working / Billing / Other and a message of 10-5000 characters;
  "You may reply to" shows your sign-in email), answered with a reference **SR-...** and "We reply by email";
  **Email us** with the support address; **If we need to look into your data** (Administrators get the link to
  Settings > Support access, everybody else "ask your Administrator"); the **Guides** by title (not online yet).
  Phone: a **Help and support** row on the Me tab with the address (tap to email), the same form and the support
  access text. Not offered in a support session.
- **`POST /v1/support/requests`** (`createSupportRequest`, tag Support; contract block `[M6-TOPS-06]`, 343
  operations): a signed-in person's message (browser or phone; never an API key or a support session, `403`), with
  `Idempotency-Key`, `422` for a short or long message, and at most `SUPPORT_REQUESTS_PER_HOUR` (5) per person an hour
  (`429` with `Retry-After`). Stored in the organisation (**migration 0660**, `app.support_request`, FORCE RLS, in the
  full data export as `support_requests`), audited (`support.request.created`, without the text), and mailed through
  the outbox: to `SUPPORT_EMAIL` with the reference, the organisation (name, slug, id), the person and roles, the plan,
  the app and server versions, the user agent and the message (never a secret), and a confirmation to the person.
- **One support address** for the web, the phone and the API: `SUPPORT_EMAIL` in `packages/schemas/src/support.ts`
  (`support@assettrack.com`, a placeholder until the domain is decided); the public "Delete your account" page reads it
  from there now. New settings `SUPPORT_EMAIL` (default: that address) and `SUPPORT_REQUESTS_PER_HOUR` (5). New mail
  templates `support.request` and `support.request-received`.
- **Operator console: the Audit log's filters, details and export** (founder 2026-12-11, ED-58 amendment; AUDIT
  B.87). **Filters** kept in the address: Operator, Organisation (the organisation row's **Actions** > **Audit log**
  still opens it set), Action (grouped: Sign-in, Organisations, Plans and billing, Support, Data retention), Outcome,
  From / To, and **Clear filters**. **Select an entry** (or its **Details** button, or Enter) for a drawer like Settings >
  Audit log's: time, operator, organisation, outcome, IP address, browser, request id, the action's code, and what it
  recorded (a plan change as a before / after table, a reason, a support session's id, level, reason and end, a
  support request's method, path and status); secrets show as "Hidden". **Export CSV** downloads the filtered list.
- **API** (contract block `[OPS-AUDIT]`, 343 operations): `GET /v1/operator/audit-events/export`
  (`exportOperatorAuditEvents`; CSV with a byte order mark and the formula guard, one line per entry, at most 100,000)
  and `GET /v1/operator/operators` (`listOperators`, the operator filter). `GET /v1/operator/audit-events` takes
  `operator_id`, `action`, `outcome`, `from`, `to`, `support_session_id` and `group=support_session`, and every entry
  answers `user_agent`, `request_id` and `group`. **Migration 0680** adds two indexes on `identity.operator_audit`.
- **Operator console: find an organisation** (founder 2026-12-11; AUDIT B.88; runbook
  [operator-console.md](engineering/operator-console.md) section 4a). Above the **Organisations** table: the search
  now also finds the first owner's email; filters **Status**, **Plan** (or **Lapsed (contract ended)**), **Payment**,
  **Owner** (invitation pending / joined), **Set-up** (not offered / in progress / finished / hidden), **Support
  access** (granted / none) and **Created from / to**; sort by clicking **Organisation**, **Active assets**, **Users**
  or **Created** (`aria-sort`); the number found ("12 organisations"), **Clear filters**, and pages of 50. The filters
  and the sort are in the address (bookmarkable; **Back** returns to the previous filters; `/operator` still opens the
  whole list). All on the server: `GET /v1/operator/organisations` (`listOperatorOrganisations`, operator-only) takes
  the new, additive query parameters `status`, `plan`, `lapsed`, `payment`, `owner`, `setup_guide`, `support`,
  `created_from`, `created_to`, `sort`, `cursor`, `limit` and `include_total`, and answers `page` (cursor pagination;
  before, up to 500 organisations at once); a bad value is `400 bad-request` naming the parameter, a cursor of other
  filters `400 invalid-cursor`. No migration. The mock API has three more organisations (Stark Logistics, Hooli
  Systems, Vandelay Imports) so every filter has a match.

### Changed

- **Operator console: the Audit log in plain words** (founder 2026-12-11, ED-58 amendment; AUDIT B.87). Every action
  has words, newer ones too (before, `operator.support.request`, `operator.support.session_ended` and others showed
  their codes): "Signed in", "Sign-in failed", "Suspended organisation", "Changed plan", "Started support session",
  "Support session ended", "Support viewed assets", "Support was refused (read-only)" and so on; the older labels are
  now in the past tense ("Suspend organisation" is "Suspended organisation"). **The requests of a support session are
  one line** ("Support session by {operator} for {organisation}: 20 requests, 12:41-12:43", "1 refused" when some were)
  that opens to its requests, instead of one line per request; untick **Group the requests of each support session**
  for one line each. The time and the operator share the first column; the "Showing the events of ..." banner is
  replaced by the Organisation filter. API: `OperatorAuditEvent.action` is now an enum of the 22 actions (a new one is
  a contract change); the detail is redacted on read like the organisation's audit log.

- **Form labels say "(optional)" instead of "(required)"** (founder 2026-12-11, design system W8, the GOV.UK pattern).
  On the web app and the phone app a field a person may leave empty says "(optional)" in muted text after its label;
  required fields carry no text marker but stay `required` / `aria-required="true"`, so screen readers still announce
  them and the validation messages are unchanged. Sign-in, sign-up, password reset, two-step and the other auth
  forms show no markers at all. Checkboxes, radio groups, selects that always have a value, read-only values and search
  or filter boxes carry none either (`Field hideOptional`). Accessible names change with the labels ("Name (required)"
  is now "Name", "Notes" is now "Notes (optional)"). Selects and pickers now pass `aria-required` to the control (before,
  only the visible "(required)" said so). The import column list no longer marks fields "(required)": the mapping
  problems ("Choose a column for the category ...") say which fields must be matched. Hints that started with
  "Optional." or "Required." lost those words.

- **Operator console: one Actions menu per organisation** (founder 2026-12-11). The Organisations table's row actions
  (Resend invitation, Plan, Audit log, Suspend / Reactivate) wrapped into a tall stack of mixed buttons and a link once
  the Support access column made the table wide. Each row now has one **Actions** button (⋯, "Actions for {name}")
  that opens a menu: **Resend invitation** (only while the owner is invited and the organisation active), **Plan...**,
  **Audit log** (still a link), a separator, then **Suspend...** (in the danger colour) or **Reactivate...**; the
  confirmation and Plan dialogs are unchanged. **Start support session...** moved into the menu as well (below). The
  accessible names "Suspend {name}", "Plan of {name}", "Audit log of {name}" and "Resend invitation for {name}" are
  gone (the menu items are named by their text); the operator guide and the M4/M6 checklists say "the **Actions** menu
  (⋯) > ...".

- **Operator console: the Support access column is one short line** (founder 2026-12-11). An organisation with a
  support access grant showed a long warning-coloured badge "Support access granted until ... (Read-only)", the note
  and a **Start support session** button, which made its row three times taller. The column now shows one calm (info)
  badge, **Read-only until Dec 12, 11:12 AM** or **Changes allowed until ...** (the year only when it is not this
  year); the full sentence and the Administrator's note are in the badge's tooltip (it takes keyboard focus, and
  screen readers read both as its description). **Start support session...** is now the first item of the row's
  **Actions** menu (⋯), offered only while a grant is in force and the organisation is active, and opens the same
  dialog (reason and authenticator code). The accessible name "Start support session in {name}" is gone. No API
  change.

### Removed

- **The operator console's approval of a second Free organisation** (founder decision 2026-12-11, plan decisions 30
  and 31 amended, ED-78 amendment). The **Sign-ups** page no longer lists people waiting for a second Free
  organisation and has no **Approve second Free organisation** or **Approve an email in advance**; it keeps the sign-up
  funnel and the paid but unfinished sign-ups. The rule is simply one Free organisation per verified email; any other
  needs a paid plan. Nothing changes for customers: a second Free organisation is refused with **You already have a
  Free organisation** and the paid plans are offered. For a special case (an IT contractor who looks after several
  schools) the operator uses **Organisations > Create organisation**: creates the organisation, invites the person as
  its owner and sets the plan. API: `GET /v1/operator/signup-approvals` (`listOperatorSignupApprovals`) and
  `POST /v1/operator/signup-approvals` (`approveOperatorSecondFreeOrganisation`) are removed with their four schemas
  (operator-only routes, not covered by the public deprecation promise); 340 operations (was 342). An approval given
  before no longer lets a second Free organisation through. No migration: the table `identity.free_org_approval` stays,
  unused, until a later contract step drops it (ED-64).

### Deprecated

- **`approval_requested`** of `403 second-free-organisation` and of the "Create your organisation" step
  (`CreateOrganisationStep`) is always `false` and marked `deprecated` in the contract; it is removed after the 6-month
  deprecation period (not before 2027-06-11). The web's "We were asked to approve ..." note is gone. See the
  [API changelog](developers/changelog.md).

## 0.6.6 - 2026-12-11 - Plan limits and the support console

Each plan now also limits stored files, how long the audit log is kept and how many imports and exports run at once
(M6-TOPS-03, M6-BILL-03); paid but unfinished sign-ups are refunded. ED-81; AUDIT B.82; migrations 0600, 0640; user guide
[21](guides/21-plans-and-billing.md); founder steps in [m6-checklist.md](acceptance/m6-checklist.md) "Plan limits".

### Added

- **Plan limits: storage per plan.** Free 1 GB, Starter 10 GB, Pro 50 GB of files and photos, Enterprise by agreement
  (250 GB to start). At the limit a new upload is refused with "Your plan includes 1 GB of files. Delete files or
  upgrade." (`403 storage-limit-reached`); downloading, deleting files and every export keep working. A warning at 90 %
  on the banner like the asset meter; a storage bar on Settings > Plan and billing. List exports, label sheets and full
  data-export archives never count (they expire).
- **Plan limits: audit log retention per plan.** The plan sets the longest the audit log is kept (Free 1 month, Starter
  12, Pro 36, Enterprise 36 or as agreed); Settings > Audit log offers less, never more, and greys longer choices out
  with "Available on Pro". A smaller plan never shortens the log at once: the Administrators get a notice (in the app,
  by email, on the banner) and the shorter retention applies 30 days later (`AUDIT_RETENTION_NOTICE_DAYS`); a bigger
  plan applies at once. Organisations that already exist start from 36 months, so the ones on Free or Starter get the
  notice from the first daily run after this release.
- **Plan limits: fair imports and exports.** Imports at a time per organisation (Free 1, Starter 2, Pro 3, Enterprise 4)
  and list exports waiting at once (3, 5, 8, 12; new `429 export-quota-exceeded`), rows per import file (5,000, 25,000,
  100,000, 100,000), each refusal naming the plan. Full data exports are not limited.
- **Plan limits: paid but unfinished sign-ups.** A Razorpay payment for a sign-up whose organisation was never created
  is cancelled and refunded in full through Razorpay after 7 days by a daily job (`BILLING_UNFINISHED_SIGNUP_DAYS`,
  `BILLING_UNFINISHED_REFUND`), the person gets an email; a refund Razorpay refuses becomes an operator's task.
- **Plan limits: over the storage of a smaller plan (founder 2026-12-10).** An organisation that stores more than its
  plan includes (10 GB used after moving from Starter to Free) keeps its files and cannot upload new ones, as before;
  now the day it went over is recorded (migration 0640) and its Administrators get an email and a notification when it
  first goes over and then once a month ("Your organisation is over its file storage": the use against the limit, that
  nothing is deleted, how to fix it, and Settings > Data export). The banner and the storage meter say "Over your
  plan's file storage since (date)" with links to Data export and Plan and billing; `GET /v1/plan` adds
  `storage_over_since` and the warning `storage_over_limit`. The long-term rule (after 12 months continuously over,
  warnings 30 and 7 days before and a full data export offered, the oldest files are removed down to the limit) is
  decided and recorded in ED-81 but **not built** (backlog M6-TOPS-05; the Terms of Service must state it).
- **Plan limits: operator console.** The Plan dialog sets a storage limit (GB) and the longest audit retention
  (months) per organisation and shows the storage used and the retention in force; the Sign-ups page lists the paid but
  unfinished sign-ups with **Mark refunded** (`GET /v1/operator/unfinished-signups`, `POST .../{id}/resolve`, 334
  operations).

### Changed

- **The sign-in page no longer links to Delete your account** (founder 2026-12-11): the public page `/delete-account`
  stays (the app stores ask for its address) and is linked from the phone and the "being deleted" page; ED-80 amended.
- **Plan limits: Settings > Plan and billing redesigned** (founder review 2026-12-10): one width for the whole page, a
  summary card (plan, how it is paid, the price "₹3,499 a month", renewal or end, the payment state, Show invoices and
  Cancel subscription), a usage card (active assets, storage, licences, users and the audit retention, each warning in
  its meter), "What your plan includes" removed (the current plan's card in Change plan is highlighted), prices
  without ".00" and in Indian grouping (₹1,09,990), the monthly / yearly toggle above the plans.
- **Plan limits:** `GET /v1/plan` adds `quotas`, `audit_retention`, `limits.storage_bytes`, `usage.storage_bytes` and the
  warnings `storage_near_limit`, `storage_at_limit`, `audit_retention_reducing`; `GET /v1/settings/audit-log` adds the
  plan's maximum, the choices and a pending reduction; `IMPORT_MAX_CONCURRENT` (now a ceiling over the plans) defaults
  to 4.

### Support console

With the customer's permission our staff can look into the customer's web app to help: time-boxed, approved by the
organisation, fully audited, no standing access. M6-TOPS-04. ED-82; AUDIT B.83; migration 0620; user guide
[24](guides/24-let-support-look-in.md); runbook [operator-console.md](engineering/operator-console.md) section 9;
founder steps in [m6-checklist.md](acceptance/m6-checklist.md) "Support console".

#### Added

- **Settings > Support access** (Administrators): grant support access for **1 hour, 24 hours (default) or 7 days**,
  **read-only** by default or **Allow changes** by choice, with an optional note or ticket reference; **Revoke** at any
  time; it expires by itself; a new grant replaces the one in force. The page lists earlier grants and every support
  session (who from the Asset Tracker team, when, why, until when) with what each one looked at and did.
- **Operator console**: an organisation with a grant shows "Support access granted until ..." with its level and note;
  **Start support session** asks for the authenticator code again and a reason, then opens the customer's web app in
  support mode; a **Support sessions** list with **End**.
- **Support mode** in the web app: a permanent banner "Support session for <organisation> by <operator> — read-only —
  ends at ..." with **End session**; a session lasts at most an hour (`SUPPORT_SESSION_MINUTES`, 60) and never past the
  grant; personal features (notifications, saved views, Security, switch or create an organisation) are hidden; when it
  ends the browser shows "The support session ended". The phone app has no support mode.
- **Limits**: a read-only session is refused every change (`403 support-read-only`); at every level a support session
  never reaches passwords and two-factor, sessions, API keys, webhooks and connections, plan and billing, exports and
  the data export, the audit log, licence keys, users and roles, the organisation's settings or support access itself
  (`403 support-not-allowed`). A support session acts for the Administrator who granted access and never sees more.
- **Audit**: every request of a support session (reads included) is in the organisation's audit log as the operator,
  marked support (`support.request`; also `support.access.*` and `support.session.*`), and in the operator audit log
  (`operator.support.*`); the audit log has a **Support** badge and filter. The Administrators get a notification and an
  email when a session starts (`support.session_started`).
- **API**: `GET` / `POST` / `DELETE /v1/settings/support-access`, `GET /v1/settings/support-access/sessions/{id}/activity`,
  `GET /v1/operator/support-grants`, `POST /v1/operator/organisations/{id}/support-sessions`,
  `GET /v1/operator/support-sessions`, `POST /v1/operator/support-sessions/{id}/end` (342 operations in all); `auth.method`
  and `actor_type` `support`; the cookie `__Host-at_support`; problem codes `support-read-only`, `support-not-allowed`,
  `support-session-ended`, `support-access-not-granted`.

#### Security

- No way into an organisation without its grant in force, checked on every request; the operator's code asked again at
  every start; the session's token stored as SHA-256 only in a sign-in table the tenant role cannot read; SSO for our
  staff waits on a vendor (ED-82, Later).

---

## 0.6.5 - 2026-12-10 - Delete my account

A person can delete their own account in the phone app and on the web (App Store 5.1.1(v), Google Play's account
deletion policy, the DPDP Act's right to erasure); an Administrator can delete another person's account. M6-MOBL-02
(store readiness row 2). ED-80; AUDIT B.81; migration 0580; user guide [23](guides/23-delete-your-account.md); founder
steps in [m6-checklist.md](acceptance/m6-checklist.md) "Delete my account".

### Added

- **Delete my account, on the web**: Account > Security > **Delete my account...** opens Account > Delete account:
  what is deleted, what is kept and when; the items still checked out; the password (and the authenticator code with
  two-step verification) and the email typed to confirm. The account is switched off at once (signed out on every
  browser and phone, API keys revoked) and its personal data is erased **7 days** later
  (`ACCOUNT_DELETION_GRACE_DAYS`); the browser lands on **Your account is being deleted**. The email has **Cancel the
  deletion** until then.
- **Delete my account, in the phone app**: Me > **Delete my account** (a bottom sheet like Switch organisation), the same
  steps; it needs a connection (never queued) and waits while actions are in the queue; **Done** signs the phone out.
  Me > About > **Deleting your account** opens the public page.
- **All my logins with this email**: one tick also asks for the person's accounts in other organisations; each gets a
  confirmation link by email (72 hours, that account's own code if it has two-step verification); nothing changes
  there until the link is used, and no organisation's audit log names another.
- **The only Administrator** of an organisation is refused (`409 last-administrator`, new problem code), said up front
  with the way out (make someone else Administrator; to close the organisation, export its data and contact support).
- **For Administrators**: Settings > Users > the person's menu > **Delete account** (and **Cancel account deletion**
  within the 7 days); a notification and email when a person deletes their own account, with the number of items still
  checked out to them (`user.account_deleted`).
- **Public page** `/delete-account` (no sign-in; linked under the sign-in form, from the phone and from the page after
  a deletion): how to delete an account, what is deleted and kept, the timing. Draft text for the lawyer; the final URL
  will be on the marketing site.
- **API**: `GET` / `POST /v1/auth/me/deletion`, `POST /v1/auth/account-deletion/confirm` and `/cancel` (public, the
  mailed links), `GET` / `POST` / `DELETE /v1/users/{id}/deletion` (332 operations). The erasure itself is ED-62's person
  erasure, run hourly by the scheduler as the retention role (`account.deletion-erase`).

### Changed

- Expo SDK 58 patch releases in the phone app (apps/mobile, exact pins, all past the pnpm release-age wait): `expo` 58.1.1 to 58.1.2, `@expo/metro-runtime` 58.0.18 to 58.0.19, `expo-file-system` 58.0.16 to 58.0.17, `expo-router` 58.0.34 to 58.0.35, `expo-secure-store` 58.0.3 to 58.0.4, `expo-status-bar` 58.0.5 to 58.0.6, `react-native` 0.88.1 to 0.88.2, `react-native-screens` 4.30.1 to 4.31.0. `expo install --check` now reports every package matching the SDK.

## 0.6.4 - 2026-12-10 - Small fixes

### Fixed

- **Failed `__next.*.txt` requests in the browser's network log** (founder report, 2026-12-10): with the production
  export served by `scripts/serve-static.mjs` from a Windows build (the founder's `http://localhost:3001`, the checklist
  runs), every visible link prefetched `<route>/__next.!KGFwcCk.assets.__PAGE__.txt` and got a `404`; Next fell back to a
  normal navigation, so pages worked but every link cost a failed request and a full navigation. Next 16.4 on Windows
  writes those files nested (`__next.!KGFwcCk/assets/__PAGE__.txt`), the client asks for the flat name (the Linux build,
  which ships, writes it). The static server now maps the flat name to the nested file when the flat one is missing; the
  Caddyfile of ADR-0002 carries the same rule (guarded, a no-op for a Linux export), CloudFront needs none for a Linux
  build; `pnpm build` notes a nested export. `next dev` was never affected. Restart `serve-static.mjs`, no rebuild.
  AUDIT B.80; ADR-0002 amendment "Segment prefetch files"; tests `segment-prefetch.test.ts`, `e2e/segment-prefetch.spec.ts`.

---

## 0.6.3 - 2026-12-10 - Razorpay payments

Card plans are paid through **Razorpay** (plan decision 33, 2026-12-10): M6-BILL-01 and the card parts of M6-BILL-03.
ED-79; AUDIT B.79; migration 0560; runbook [engineering/razorpay.md](engineering/razorpay.md); user guide
[21](guides/21-plans-and-billing.md); founder test-mode steps in [m6-checklist.md](acceptance/m6-checklist.md). Prices
are still not decided (F-23): a plan without a Razorpay plan configured says "Prices are not set yet" and cannot be
bought. The fake provider stays for development and tests.

### Added

- **For organisations (Administrators): paying by Razorpay.** Settings > Plan and billing shows each plan's monthly
  and yearly price once it is set; **Upgrade** or **Change plan** opens Razorpay Checkout (card, UPI, net banking and
  the other methods Razorpay offers) and the plan changes when the payment is confirmed on our server. Closing
  Razorpay's window changes nothing.
- **Card subscription** section: whether the plan is paid, renews on or ends on which day, **Update the payment
  method** (Razorpay's page) after a failed payment, **Cancel subscription** (the plan stays to the end of the paid
  period), and the **invoices** with links to Razorpay's invoice pages.
- **A failed renewal** keeps the plan for 7 days (`BILLING_PAYMENT_GRACE_DAYS`) while Razorpay retries; the
  Administrators get a notification and a mail ("Plan payment failed"); after the grace the Free limits apply until it
  is paid. Nothing is deleted or locked.
- **Change plan** (Starter and Pro, monthly or yearly) is a new payment; the old subscription is cancelled at once.
  There is no proration: the unused days of the old period are not refunded (the screen says so before paying).
- **The soft limit** on Starter and Pro paid by card (ED-77 founder question 3): over the active-asset limit, adding
  keeps working for 30 days and up to 20 % more (Starter 600, Pro 3,000), with a warning; then the limit applies as
  before. Free and invoiced plans keep the hard limit. `PLAN_SOFT_LIMIT_DAYS`, `PLAN_SOFT_LIMIT_PERCENT`.
- **Sign-up and Create an organisation on Starter or Pro pay first** in Razorpay Checkout; the organisation is created
  once the payment is confirmed. A payment whose organisation was never created (the window closed) is used by the next
  try: nobody pays twice.
- **For operators:** the console's Plan dialog shows the organisation's Razorpay subscription, read-only (status,
  plan, interval, period end, cancel at period end, payment failure). Plan changes by Razorpay are written in the
  operator audit log (`operator.organisation.plan_checkout`, `operator.organisation.plan_payment`) and in the
  organisation's audit log (`plan.changed`, `plan.payment_failed`, `plan.subscription_ended`,
  `plan.subscription_cancelled`). The CLI `billing:razorpay-sync-plans` creates the Razorpay plans from the amounts
  the founder gives (in paise; `--dry-run`) and prints the settings to set. The opt-in live check
  `apps/api/scripts/razorpay-live-test.mjs` (test keys only).
- **For developers (API):** `POST /v1/plan/checkout/confirm`, `POST /v1/plan/subscription/cancel`,
  `GET /v1/plan/invoices` and Razorpay's `POST /v1/billing/razorpay/webhook` (public, signed; 325 operations, was
  321). `POST /v1/plan/checkout` takes `interval` and, with Razorpay, answers the plan unchanged plus `checkout` (what
  Razorpay Checkout needs). `GET /v1/plan` gains `payment_provider`, `subscription`, `soft_limit`, `offers[].prices`
  and the warning `assets_over_limit`. `POST /v1/signup/checkout` and `POST /v1/auth/new-organisation` on a paid plan
  answer `202` `PaymentRequired` first, then `201` when sent again with Razorpay's three values. Problem codes
  `payment-verification-failed` (400) and `payment-provider-error` (502); the `checkout-unavailable` text widened. The
  notification type `plan.payment_failed`. The operator's plan detail gains `subscription`.
- **Settings:** `PAYMENT_PROVIDER=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (or `_FILE`),
  `RAZORPAY_WEBHOOK_SECRET` (or `_FILE`), `RAZORPAY_API_BASE_URL`, `RAZORPAY_PLAN_STARTER_MONTHLY`, `_STARTER_YEARLY`,
  `_PRO_MONTHLY`, `_PRO_YEARLY`, `BILLING_PAYMENT_GRACE_DAYS` (7), `PLAN_SOFT_LIMIT_DAYS` (30),
  `PLAN_SOFT_LIMIT_PERCENT` (20) (`.env.example`, docker-compose).
- **Migration 0560** (expand-only): `identity.billing_subscription` and `identity.billing_event` in the control plane.

### Changed

- The web's edge headers: `Permissions-Policy` allows `payment` for Razorpay's frame
  (`payment=(self "https://api.razorpay.com")`) and `Cross-Origin-Opener-Policy` is `same-origin-allow-popups`
  (3-D Secure and UPI apps open popups).

### Security

- A plan changes only on a payment our server verified: Razorpay's signature checked in constant time with the
  subscription id we created for that organisation, and the subscription fetched from Razorpay on the plan it was
  created on. Webhooks are checked against their signature before anything is read and acted on once per event id;
  their payloads are not kept. The key secret, the webhook secret and the payment signature are never logged. No tenant
  database role can read the new tables.

## 0.6.2 - 2026-12-10 - Sign in finishes a sign-up

Founder decision of 2026-12-09: a person who signed up but did not finish simply signs in and is taken where they left
off; and a security fix of the sign-up's password. ED-78 amendments of 2026-12-09; AUDIT B.78; migration 0550; user guide
[22](guides/22-sign-up.md); founder checks in [m6-checklist.md](acceptance/m6-checklist.md).

### Changed

- **Sign in finishes a sign-up.** Signing in with the email and password of a sign-up that is not finished (no
  account matches them) no longer says "wrong email or password": when the email is not confirmed yet the sign-in page
  shows **Confirm your email** (the address, **Send again** for a new link, **Use a different email**); when it is
  confirmed it shows **Create your organisation** in place, the same step as the mail's link (the organisations that
  invited the email first, then create; one Free organisation per person as before). Creating or joining signs the
  person in and opens the dashboard; until then nobody is signed in. Signing in never confirms the email: only the
  link does.
- **A second Free organisation must be paid** (founder decision 2026-12-10, plan decision 30 amended). When your email
  already created a Free organisation, **Create organisation** (on the sign-up page and in the user menu's **Create an
  organisation**) says "Each person can create one Free organisation. To create <name>, choose a paid plan for it." with
  **Create on Starter**, **Create on Pro** (the placeholder checkout) and **Change the name**. The "Ask us to approve"
  button and the "We have asked" state are gone. The operator console's **Sign-ups** page and its approval stay, for
  requests made before and for special cases the operator handles (the operator can also create an organisation for
  someone and set its plan). Joining organisations that invited you is never limited.
- **The deprecation promise is 6 months, not 12** (ED-76, amendment of 2026-12-10): a deprecated API operation keeps
  working for at least 6 months after it is announced in the API changelog.
- **The sign-in page no longer has "Finish creating your organisation"**, and the `/signup/resume` page is gone:
  signing in does it. "Don't have an account? Sign up" stays.
- **API:** `POST /v1/auth/login` answers `signup_verification_required` or `signup_organisation_required` (with the
  step and a 30-minute `signup.token` that the step's routes take in place of the link's token; their `token` field now
  takes up to 1000 characters) only when no login matches and a waiting sign-up's password does. A wrong password, an
  unknown email, an expired sign-up, sign-up switched off or an organisation named still answer the same
  `401 invalid-credentials`, at the same cost and counted by the same lockout. The phone's sign-in answers
  `403 signup-unfinished` ("finish it on the web"). No operation was removed or deprecated: `/signup/resume` was a web
  page over `POST /v1/signup/resend`, which stays.

### Removed

- **API:** `POST /v1/signup/approval-request` and `POST /v1/auth/new-organisation/approval-request` (added in 0.6.1,
  2026-12-09): they answer `404` now. Removed at once, without a deprecation period, as a founder exception (ED-76,
  amendment of 2026-12-10): one day old, no external API users yet (the Cloud beta is not live), and the web was their
  only caller. Use a paid plan (`POST /v1/signup/checkout`, or a `plan` in `POST /v1/auth/new-organisation`). The
  `second-free-organisation` problem says "choose a paid plan" (title, detail, `fix`). Nothing is dropped from the
  database (expand-only): the table of approvals, the statuses and the operator's `GET`/`POST
  /v1/operator/signup-approvals` stay. 321 operations (was 323).

### Security

- Every failed sign-in now does one more password verification (the sign-up's hash or a dummy), so an unknown email, a
  wrong password and a pending sign-up cost the same; failures against a sign-up count toward the same per-account and
  per-address lockout. The sign-in's token is encrypted with the server's secret box, bound to its sign-up and the
  sign-up's current password, and stops working when the sign-up is finished, a new password is set from the link or
  after 30 minutes; it is not a session.
- **A waiting sign-up's password can no longer be taken over.** Signing up again with the email of a sign-up that is
  waiting used to replace its password: someone who knew your email could sign up "again" with their own password, and
  when you opened the link and created your organisation, they could sign in to it. Now signing up again only sends a
  new link (the password and the name stay), and the link's page asks **Enter your password** (the one you chose) or
  **Forgot the password you chose? Set a new one** before the password is used; creating, joining and the checkout
  answer `403 signup-password-required` until then, and signing in shows **Create your organisation** only once the
  password was confirmed from the link. API: `POST /v1/signup/password`, `POST /v1/signup/password/new`,
  `CreateOrganisationStep.password_confirmed`; migration 0550 (expand-only).

## 0.6.1 - 2026-12-09 - Plans and self-service sign-up

The first M6 (Cloud launch) pieces that need no founder accounts: plans and the active-asset meter (M6-BILL-02, M6-BILL-04),
operator-managed plans (M6-BILL-05), public self-service sign-up (M6-TOPS-01) and its organisation limits (M6-TOPS-03).
ED-77, ED-78; AUDIT B.77, B.78; migrations 0510, 0520 and 0540; founder checks in
[m6-checklist.md](acceptance/m6-checklist.md); user guides [21](guides/21-plans-and-billing.md) and
[22](guides/22-sign-up.md). The payment provider is still a founder decision (F-17): card plans run on a built-in fake
provider in development and tests only.

### Added

- **Plans** (ED-77): Free (250 active assets, 25 licences, API 60 a minute), Starter (500, site limits, 120), Pro
  (2,500, the SAML add-on, 600) and Enterprise (by agreement). **Every organisation starts on the Free plan; an
  operator sets another plan** (no exemption): after this update every existing organisation is on Free until an
  operator sets its plan; the demo seed puts the demo organisations on Pro. The plan table lives in one place in the code; each organisation's plan, how it is
  paid (card, invoiced, none), limit overrides, add-ons, contract dates and a note live in the control plane
  (`identity.tenant_plan`). No price is shown until prices are decided (F-23). After a contract's end and its grace (14 days) the Free limits apply.
- **The active-asset meter**: retired, disposed and archived assets never count. At the limit adding active assets is
  refused with `403 plan-limit-reached` ("Your plan allows 250 active assets. Retire assets or upgrade."): a new asset,
  clone, receipts, restore, a status out of Retired, imports and the Snipe-IT importer (an import that does not fit is
  refused as a whole); reading, exporting, check-out and check-in, retiring and archiving always work. Free stops at 25
  licence records; a new location-scoped role needs Starter or higher (`403 plan-feature`); module flags answer
  `403 plan-feature` on a module's routes (every plan has every module today).
- **Settings > Plan and billing** (Administrators): the plan, usage bars, what the plan includes, the contract; an
  invoiced plan says "Your plan is managed by your account manager"; otherwise **Change plan** (the placeholder checkout
  in development). A banner from 90 % of a limit on every page; the limit sentence on every screen that adds.
  `GET /v1/plan`, `POST /v1/plan/checkout`.
- **The operator console's Plan action** (decision 31): plan, payment way, overrides, the SAML add-on, contract dates,
  grace, note; every change in the operator audit log; the list shows plan, payment and contract end. A daily scheduler
  job mails every operator 30 and 7 days before a contract ends and records a lapse (`cli plans:contract-check` runs it
  now).
- **Public sign-up** (ED-78): a link by email (48 hours); the organisation is created in seconds on Free with the
  person as its Administrator, signed in, the set-up guide open (two steps since 2026-12-09: see Changed). **One Free organisation per person** (decision 30): a second needs a paid plan or
  the operator's approval (the console's new **Sign-ups** page, with the funnel). A honeypot, a signed timing check and
  daily limits per address and email (refusals in the security log) instead of a CAPTCHA. `SIGNUP_ENABLED` is off in
  production until the launch.
- Settings `PAYMENT_PROVIDER`, `PLAN_GRACE_DAYS`, `PLAN_REMINDER_DAYS`, `ENTITLEMENTS_CACHE_SECONDS`, `SIGNUP_ENABLED`,
  `SIGNUP_LINK_HOURS`, `SIGNUP_FINISH_DAYS`, `SIGNUP_MIN_FORM_SECONDS` and four `SIGNUP_*` daily limits
  (`.env.example`, docker-compose).

### Changed

- **Phone app, Me:** the note under Help and support now says what to do: "Lost this phone? Sign it out from the web
  app: open the menu under your name and choose Security." (founder 2026-12-09).
- **Sign-up in two steps** (founder 2026-12-09, ED-78 amendment): the sign-in page says "Don't have an account?
  **Sign up**". Sign up asks only for your name, work email and password; then **Check your email**. The link confirms
  the email and opens **Create your organisation**: the organisations that invited your email come first, each with
  **Join** (so an invited person joins instead of creating a duplicate), then the organisation's name. Creating works as
  before (Free, you its Administrator, signed in, the set-up guide); joining signs you in to that organisation. The link
  keeps opening the step for 7 days once opened (`SIGNUP_FINISH_DAYS`); **Finish creating your organisation** on the
  sign-in page, or signing up again with the same email, sends a new link to the same step.
- **Create an organisation** in the user menu (web, next to Switch organisation) for signed-in people: the same step
  for your email, with your invitations into other organisations; the new organisation's login keeps your current
  password, and you switch to it at once (like Switch organisation). One Free organisation per person and the daily
  limits apply here too; a second Free one needs a paid plan or our approval. Hidden, like Sign up, when
  `SIGNUP_ENABLED` is off.
- API: `POST /v1/signup` no longer takes `organisation_name`; `POST /v1/signup/verify` answers the step
  (`CreateOrganisationStep`, `200`) and creates nothing; new `POST /v1/signup/organisation`, `POST /v1/signup/join`,
  `GET` / `POST /v1/auth/new-organisation`, `POST /v1/auth/new-organisation/join` and
  `/approval-request`; `approval-request` and `checkout` take an optional `organisation_name`; the operator's waiting
  sign-ups carry `source` (`public` / `in_app`). Migration 0540 (expand-only), setting `SIGNUP_FINISH_DAYS`.
- **A tidier permission picker** in Create API key (founder 2026-12-09): one compact row per area (a tri-state "All of
  ..." checkbox, the area name, a "2 of 6" or "None" summary and a chevron that opens the area's permissions), instead
  of one long two-column list. Permissions show plain labels only; the code is the tooltip, and "Show permission
  codes" (off by default, remembered in the browser) prints it under each label for developers. Web only.
- **The same picker for webhook events** in Add / Edit endpoint (founder 2026-12-09): one row per group (Assets,
  Licences, Stocktakes, Loans) with the tri-state box and a "2 of 5" / "None" summary, built from one shared component
  with the API key picker. Groups start closed, except those that already have a chosen event (Edit shows the current
  events at a glance). Events show their sentence; "Show event codes" (off by default, remembered in the browser)
  prints `asset.created` and the like under it for developers writing the receiver. Select all, Clear all, the
  "N chosen" count and "Choose at least one." stay. Web only.
- **No "which server" setup any more** (founder 2026-12-09, plan decision 32: every Cloud customer uses the same
  `app.<domain>`): the **Connect the mobile app** card (setup QR, server address field, "Preselect this organisation",
  the http warning) is gone from Settings > Organisation. It had no API operation of its own (the link was made in the
  browser), so the contract keeps every operation; only the `Me.tenant.slug` description no longer mentions the QR.
- **The phone app opens straight on Sign in** with the server address built in: `CLOUD_API_URL` in
  `apps/mobile/src/lib/config.ts` (the placeholder `https://app.assettracker.example` until the domain is registered),
  or `EXPO_PUBLIC_API_URL` from `apps/mobile/.env` for Expo Go on a LAN stack (`.env.example` added). The connect
  screen, **Scan setup QR**, the `assettracker://setup?...` link, **Change server** on Sign in and **Use another
  server** on Me are removed; Me shows the server only in development runs. The organisation is chosen at sign-in and
  with Switch organisation. An install that stored a server address before: the stored address is removed at start; a
  sign-in kept for that same address stays, one for another address is forgotten (sign in again). The camera purpose
  string no longer mentions a setup QR.
- An organisation with a plan gets its plan's API rate (ED-75: its own limit first, then the plan's, then
  `RATE_LIMIT_PER_MINUTE`).
- The operator console counts active assets like the plans (retired and disposed ones no longer count).
- `OperatorOrganisation.plan` carries the payment way, the contract end and a lapse; problem codes `plan-limit-reached`,
  `plan-feature`, `checkout-unavailable`, `signup-disabled`, `second-free-organisation` (with fixes in the error
  catalogue); `x-plan-module` on 75 operations.
- **The Change plan cards say what each plan includes** (founder 2026-12-09, "why is the plan blank?"): every card
  lists, with check marks, the active assets, software licences, users, site limits for a person, SAML (included or as an
  add-on) and the API rate of the plan (Enterprise: custom limits, invoiced with contract terms, Contact us), read from the
  plan data; a plan without a price says "Price coming soon". The current plan has the **Your plan** badge and no button;
  bigger plans say **Upgrade to Starter**; smaller plans **Move to Starter**, and when the organisation is over that
  plan's limits the card warns ("You have 1,200 active assets; Starter allows 500.") and the button is off. Four across,
  two on a tablet, one on a phone, equal heights. `PlanOffer` (`GET /v1/plan`) gains `features`, `addons_allowed`,
  `api_requests_per_minute` and `by_agreement`, all from the one plan table; no behaviour of the API changed.

### Security

- The runtime role reads only the plan columns of `identity.tenant_plan` (never the note, the sign-up email or the
  provider reference) and writes none; the sign-in role appends to the funnel without reading it; the role audit checks
  the exact grants (migrations 0510, 0520). The fake payment provider is refused at start-up when `NODE_ENV=production`.

---

## 0.5.6 - 2026-12-09 - M5 fixes and performance

The fixes of the M5 checklist run ([run file](acceptance/m5-checklist-run-2026-12-09.md), AUDIT B.75) and the M5 performance pass (M5-QA-01, AUDIT B.76).

### Changed

- **The demo webhooks start paused** (founder 2026-12-09, after the M5 checklist run): their `.example` addresses
  never resolve, so active ones failed on every event of a big import, paused themselves and mailed every
  Administrator. **Helpdesk sync** and **IT alerts channel** now start paused by an administrator, named "(demo,
  resume to try)"; **Old CRM (retired)** stays paused after failures. Their delivery logs are unchanged. A demo
  organisation seeded on 2026-12-08 gets its two active demo endpoints paused once by the next
  `docker compose run --rm migrate`; an endpoint already resumed or edited is left alone.
- The nightly performance job measures every M5 operation on 2 x 50,000 assets: `scripts/ci/perf-seed.sh` also seeds
  the M5 data model (new `scripts/ci/perf-seed-m5.sql`: 5,000 licences per organisation with seats on people and
  assets, a year of audit log and asset history, 100,000 webhook deliveries), and `scripts/ci/perf-budgets.json` grows
  from 5 to 51 endpoints (scan resolve, global search, licences and seats, the 11 reports, the Reports overview, the
  dashboard widgets, the audit log with filters and facets, the delivery log, reads with an API key).
  `perf-check.mjs` signs in as the principal each entry names (Viewer, Asset manager, Owner with the demo TOTP
  secret, or an API key it creates and revokes), takes `connections` per entry and `PERF_ONLY`; the reports and the
  overview are measured with 2 connections (budgets unchanged, reason in B.76). `perf.yml` raises the rate limit of
  its stack for the API-key entries and runs for up to 75 minutes; the job summary adds the reports and licence suites.
- Report exports read 5,000 rows per statement instead of 500: inventory CSV of 48,682 rows 13.3 s -> 4.0 s, XLSX
  15.1 s -> 5.5 s, depreciation 11.5 s -> 5.6 s, asset age 10.5 s -> 2.1 s.

### Fixed

- Reports answered HTTP 500 when several ran at once on a large organisation in the Docker Compose stack: Postgres's
  parallel queries ran out of Docker's 64 MB `/dev/shm` ("could not resize shared memory segment"). The `postgres`
  service now has `shm_size: 512mb` (at ten concurrent report requests: up to 95 % errors before, none after).
- A failed report statement was logged and answered as "current transaction is aborted" (`25P02`) instead of its own
  error: the planner setting of the reports is now put back only after success.
- **Snipe-IT: Test connection works for a new address** (checklist S3-S5). The web sent an `Idempotency-Key` with the
  test, which the API refuses for it (the answer is about a token), so every test said "We could not test the
  connection". The test now goes without the key, like API key create and webhook create and rotate; the three share
  one helper (`withoutIdempotencyKey` in `apps/web/src/lib/api.ts`). The web's mock API now refuses the key on these
  operations as the API does, and a test checks that list against the API's controllers, so a new one cannot be
  missed again.
- **Snipe-IT: a custom field value is no longer dropped when the field's key belongs to another category** (S13, every
  laptop's MAC Address in the demo). The import adds the field to the assets' category (same key, name and type) and
  keeps every value (ED-71, amendment 2026-12-09); the dry run says so for each asset. The run report also keeps the
  reasons for values left out (a value that does not fit its type, an asset checked out to an asset): they were
  cleared from the report before.
- **Reports show words, not codes** (reports step 9): Kind ("Check-out", "Loan"), Holder type ("Person"), Age band
  ("3 to 5 years"), and the stocktake result, stocktake status, resolution and depreciation "Period from" columns, on
  screen and in the CSV and XLSX exports. The API gives the words with each report column (`labels`); the rows keep
  the codes, which the filters use.
- **"Entries are kept for 1 months."**: the audit log retention texts use the singular for 1 (also "1 month" in the
  choice and the confirmation). The same fix for the loaner pool's default ("lends for 1 day"), an import file of 1
  row, a Snipe-IT source with 1 asset, a stocktake of 1 asset and "Showing 1 item".

## 0.5.5 - 2026-12-08 - API keys and the complete API

Milestone M5, tagged `v0.5.5`. The complete API: M5-API-03..05, decision ED-76, verification [AUDIT.md](AUDIT.md)
B.74, no migration, user guide [20](guides/20-use-the-api.md), developer docs [developers/](developers/README.md),
founder checklist [m5-checklist.md](acceptance/m5-checklist.md#055-checklist-developer-docs).
API keys and rate limits: M5-API-01, M5-API-02, M5-API-06, decision ED-75, verification
[AUDIT.md](AUDIT.md) B.73, migration 0440, user guide [19](guides/19-api-keys.md), founder checklist
[m5-checklist.md](acceptance/m5-checklist.md#055-checklist-api-keys).

### Added

- **Complete API: every screen action is an API operation** (M5-API-03, ED-76): a CI check (UI-API parity,
  `scripts/ci/ui-api-parity.mjs`) reads every API call of the web app and fails when one is not a documented operation
  of the contract; the list is kept as the manifest `apps/web/src/lib/ui-actions.ts` (271 actions over 301
  operations, none missing). So a script with an API key can do whatever a person can do on screen.
- **Complete API: examples for every operation** (M5-API-04): the contract (`GET /v1/openapi.json`) has an example
  request body and an example answer for every operation, a curl sample (`x-codeSamples`), and for every error code
  what it means and how to fix it (`x-problem-codes.<code>.fix`). All examples are checked against their schemas.
- **Complete API: conformance suite** (M5-API-05): an automated test walks every operation and checks the API
  conventions on each (error documents, `401`/`403`/`404`/`422`/`400`, pagination, `ETag` and `If-Match`,
  `Idempotency-Key` replay, bulk results, an audit entry for every change and an event for every new record).
- **Developer docs** (M5-API-04): [`docs/developers/`](developers/README.md), in plain English with curl, PowerShell
  and Node examples: getting started, authentication (sessions and API keys), pagination, ETag and If-Match,
  Idempotency-Key, errors (the full catalogue with fixes), webhooks (verification samples in guide 18), the API
  changelog and a **12-month deprecation policy**. Guide [20](guides/20-use-the-api.md) is the short version for the
  administrator who connects a script.
- **Developer docs: Postman collection and HTML reference** (M5-API-04): a Postman (v2.1, Insomnia imports it too)
  collection with one request per operation, generated from the contract
  (`docs/developers/asset-tracker.postman_collection.json`); a self-contained HTML reference built by
  `node docs/engineering/tools/build-api-reference.mjs` (kept as a CI artifact; not published yet).
- **Developer docs: TypeScript client ready to publish** (M5-API-04): `@assettracker/api-client` has a README and the
  package fields for npm, and a new `apiKey` option for scripts. Not published yet (founder decision, ED-76).

- **API keys** (M5-API-01, ED-75): **Settings > API keys** for Administrators: the list (name, owner, permissions,
  created, expires, last used with the address, status **Active**, **Expired**, **Revoked** or **Disabled**, and a
  **Limited** warning when the owner no longer has some of the key's permissions), filters by status; **Create API key**
  with a name, an expiry (30, 90 or 365 days, or never) and the permissions grouped by area with the presets **Read
  only** and **Custodian: check out / check in**; the key shown **once** with **Copy** and a `curl` example;
  **Revoke** with a confirmation. Phone-sized as cards. API `GET /v1/api-keys/{id}` (new), `GET /v1/api-keys`
  (`status` filter; new fields `status`, `missing_scopes`, `owner`, `last_used_ip`).
- **API keys** (ED-75): a key acts for its owner (the person who made it) and never does more than the owner can do
  at that moment: a permission the owner loses stops working for the key (`403`), a deactivated or archived owner
  stops the key (`401`, shown as **Disabled**) until the owner is active again; the owner's site limits apply too.
  Changes made with a key are in the audit log under the key's name.
- **Rate limits** (M5-API-02, ED-75): all API keys of an organisation together may make `RATE_LIMIT_PER_MINUTE`
  requests a minute (default 120; 0 = no limit, the self-hosted setting). Every key answer carries `RateLimit-Limit`,
  `RateLimit-Remaining` and `RateLimit-Reset`; over the limit the answer is `429 too-many-requests` with
  `Retry-After`. Counted in PostgreSQL, so several API servers share one count. People signed in on the web or the
  phone are not counted (`RATE_LIMIT_SESSIONS=true` counts them too); health checks never are.
- **Rate limits:** an organisation's own limit, or no limit, set by our staff with
  `cli tenant:api-limit --slug <slug> --per-minute <n>|unlimited|default` (recorded in the operator audit; applies
  within 30 seconds).

### Changed

- **Complete API:** the contract says what `GET /v1/imports/{id}/rows` does: pages of 1 to 500 rows, 100 by default
  (it said 1 to 200, 50).
- **Complete API:** CI now fails when `openapi.yaml`, `API.md`, the error catalogue or the Postman collection is not
  what its generator makes.

- **API keys:** a new key lists each permission (no `asset:*` wildcards) and can never hold `apikey:manage`; at most 50
  keys in use per organisation. Existing keys keep working as they are.
- **API keys:** the last use (time and address) is written at most once a minute per key, in one conditional
  statement, so a busy key does not write on every request.
- **API keys:** the audit log names a key in **Who** (and as a record), and the screen shows "<name> (API key)".
- **API keys** (M5-API-06, the isolation suite): the route replay and the location-scope replay run a third pass with an API key;
  a new suite covers an API key against another organisation's ids, the webhook SSRF addresses, every view (report
  views included) and the Snipe-IT staging rows, and the webhook delivery log's partitions, direct and pooled.

### Security

- **API keys:** `POST /v1/api-keys` refuses an `Idempotency-Key` (`400 idempotency-key-invalid`): the answer holds the
  secret and would have been stored for a replay. The secret was and is stored only as a hash.


---

## 0.5.4 - 2026-12-08 - Webhooks and the audit log screen

Milestone M5, tagged `v0.5.4`. Webhooks: M5-HOOK-01..03, decision ED-74, verification [AUDIT.md](AUDIT.md) B.72, migration 0420, user
guide [18](guides/18-webhooks.md), founder checklist
[m5-checklist.md](acceptance/m5-checklist.md#054-checklist-webhooks).

### Added

- **Audit log** (M5-AUD-01; decision ED-73, verification [AUDIT.md](AUDIT.md) B.71, migration 0400, user guide
  [17](guides/17-audit-log.md), founder checklist
  [m5-checklist.md](acceptance/m5-checklist.md#054-checklist-the-audit-log)): Settings > **Audit log** for
  Administrators, Asset managers and Auditors: every change with who, when, the action, the record and where from;
  filters by who, kind of actor, kind of record, action and dates (kept in the address); pages; a details panel with
  the before and after of each field (secrets always **Hidden**), a link to the record while it exists and **Show all
  changes to this record**; **Export CSV** / **Export XLSX** through the export job, audited as a sensitive read. API
  `GET /v1/audit-log` (now served; new filter `actor_type`, new fields `actor_name` and `entity_name`),
  `GET /v1/audit-log/facets`; `POST /v1/exports` takes `resource: audit_log`.
- **Audit log: how long entries are kept** (M5-AUD-02, ED-73): an organisation setting, as long as the service keeps
  them (36 months, the default) or 1 to 24 months, changed by an organisation-wide Administrator (audited). The
  nightly clean-up removes that organisation's older entries only, as the retention role, and records **Audit log
  purged** with the number and the date in the same step. API `GET` / `PUT /v1/settings/audit-log`; CLI
  `retention:run` does it too.
- **Webhooks** (M5-HOOK-01): **Settings > Webhooks** for Administrators: add an endpoint (an `https://` address, a
  description, the events to send: asset created, updated, checked out, checked in, status changed, licence expiring,
  stocktake completed, loan overdue), its **signing secret shown once** with **Copy**, **Send test event**, **Pause**
  / **Resume**, **Edit**, **Delete**. Each event is a signed JSON `POST` whose `data` is the record as the API returns
  it. API `/v1/webhooks` (13 operations), new permission `webhook:manage` (Administrators, organisation-wide only).
- **Webhooks: delivery, retries and the log** (M5-HOOK-02, M5-HOOK-03): `X-Signature: v1=<HMAC-SHA256>` over
  `<X-Timestamp>.<body>`, `X-Event-Id`, `X-Delivery-Id`; a 10 s limit; 8 tries over about 24 hours with growing,
  jittered waits, then **Failed**; an endpoint that keeps failing pauses itself and every Administrator gets a **Webhook
  paused** notification and e-mail. The endpoint page has the **delivery log** (filter by status and event; open one
  for the headers, body, answer and every try; **Send again**) and **Rotate secret** (the old secret keeps signing
  next to the new one for 24 hours, or stop it at once). Signature checks in Node, Python and PowerShell in guide 18.
- **Webhooks, demo data** (founder request 2026-12-08): every demo organisation gets three webhooks with a delivery
  log of the last weeks: **Helpdesk sync** (working, its last two tries failed, one failure sent again), **IT alerts
  channel** (always answers, one try after a 429) and **Old CRM (retired)** (paused after failures). Their secrets are
  encrypted like real ones and the logged bodies are signed with them. The addresses use the reserved `.example`
  names, so real events sent to the active ones fail at the name lookup and nothing leaves the machine. Added by
  the demo seed (also to existing demo organisations, once); `docker compose run --rm migrate` tops them up.

### Changed

- **Audit log:** the audit log is redacted again whenever it is read, and licence keys and encrypted values are added
  to the names that are always redacted. The retention role may now add an organisation's own clean-up entry to its
  audit log (and nothing else new); the app's own database role still cannot delete an entry. The contract no longer
  offers the audit log as CSV with `Accept: text/csv`: files come from the export job.
- **Webhooks:** a new outbox event `asset.status_changed` when an asset's status changes (an edit, marked lost or
  found, disposed of), next to the action's own event.
- **Webhooks:** the outbound HTTP client of the Snipe-IT importer also sends POST requests with a body and can keep the
  first part of a long answer; `OUTBOUND_PRIVATE_ALLOWLIST` now applies to webhooks too.
- **Webhooks:** the retention job also drops the months of the delivery log past
  `WEBHOOK_DELIVERY_RETENTION_MONTHS` (default 3); new settings `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_MAX_ATTEMPTS`,
  `WEBHOOK_RETRY_BASE_SECONDS`, `WEBHOOK_PAUSE_AFTER_FAILURES`, `WEBHOOK_SECRET_OVERLAP_HOURS` (`.env.example`).
- **Webhooks:** the contract's list of organisation-wide-only permissions now names `integration:manage` (missing
  since 0.5.2) and `webhook:manage`.

### Security

- **Webhooks:** endpoint addresses go through the SSRF guard when saved and on every connection: the name is resolved
  once in the connection's own lookup and every address checked (no DNS rebinding), private, loopback, link-local,
  cloud metadata and IPv4-mapped addresses refused, `https` required unless allow-listed, redirects never followed.
  Signing secrets are envelope-encrypted, returned only by create and rotate (both refuse an `Idempotency-Key`),
  never logged, audited or exported.

---

## 0.5.3 - 2026-12-08 - Reports and dashboard (with the 0.5.2 Snipe-IT importer)

Milestone M5 (M5-RPT-01..04), tagged `v0.5.3`. It also releases the work listed below under 0.5.2: it shares `main`
with this release and was never tagged on its own, so `v0.5.3` is its release too. Decision ED-72; verification [AUDIT.md](AUDIT.md) B.70; migrations 0380 and 0381; user
guide [16](guides/16-reports.md); founder checklist
[m5-checklist.md](acceptance/m5-checklist.md#053-checklist-reports-and-dashboard).

### Added

- **Reports** (M5-RPT-01, M5-RPT-02): a **Reports** page in the menu with eleven reports: **Inventory**, **Assets by
  location**, **Assets by assignee**, **Asset age**, **Warranty expiry**, **Licence expiry**, **Check-out history**,
  **Stocktake differences**, **Cost summary**, **Loaners and overdue** and **Depreciation**. Each has its own filters,
  a **Columns** chooser, sorting by its column headings, pages, and **Export CSV** / **Export XLSX** through the
  export job with a download when ready (audited). Money is shown in its own currency and totals are per currency,
  never added across currencies. API `GET /v1/reports`, `GET /v1/reports/{key}`; `POST /v1/exports` takes
  `resource: report`, `format: xlsx` and `columns`.
- **Dashboard** (M5-RPT-03): an **At a glance** section under the tiles with assets by status, category and place,
  warranties and licences expiring in 30 days, overdue returns, recent activity and low stock; each widget loads on
  its own when it comes into view, with a placeholder, and covers only what the user may see (sites included). API
  `GET /v1/dashboard/counts`, `/expiring`, `/overdue`, `/activity`, `/low-stock`.
- **Straight-line depreciation** (M5-RPT-04): a model's **Residual value (%)** next to its depreciation months; an
  asset's own **Depreciation period (months)** and **Residual value**; a **Book value** card on the asset page
  (computed when read, never stored) and the depreciation report. API `GET /v1/assets/{id}/depreciation`; fields
  `residual_percent` (models), `depreciation_months` and `residual_value` (assets).
- **Reports overview** (founder request 2026-12-08): **Reports** in the menu now opens an overview: a **Period** (last
  7, 30 or 90 days, 12 months, or custom dates; kept in the address), six summary cards with the change against the
  previous period (overdue returns, licences with no free seats, licences and warranties ending in 30 days, open
  repairs at the end of the period against its first day; assets missing in stocktakes completed in the period
  against the period before), each opening its report or list; activity charts per day, week or month (assets,
  people, stock, licences) with the previous period dashed, a table of the numbers and **Download CSV**; and every
  report as a card in five groups. Days are UTC days. Each card and series needs its own read permission and covers
  the user's sites. API `GET /v1/reports/overview`.

### Changed

- **Permissions:** the new `report:read` for the Asset manager and the Auditor (the Administrator has everything); the
  Auditor may now also export (`export:run`). Technicians and Viewers have no reports; the dashboard is for everyone.
- The list exports (assets, people, locations, stocktake items) can also be written as XLSX through the API.
- The report runner moved to `/reports/run`; old links `/reports?report=...` still open the report (2026-12-08).
- **Dashboard:** one overdue list (founder decision 2026-12-08): **Overdue check-outs** under **Needs attention** now
  shows the holder (loan or check-out), due date and days late, the longest overdue first, with a link to the report;
  the separate **Overdue returns** widget of **At a glance** is gone.
  Likewise one low-stock list (founder report 2026-12-08): the **Low stock** panel under **Needs attention** stays
  (count, **View all**); the second **Low stock** widget of **At a glance** is gone, and **Expiring in the next 30
  days** and **Recent activity** share its row.
  **Needs attention** is laid out without a gap (founder report 2026-12-08): **Overdue check-outs** takes the whole
  width, **Low stock** and **Open repairs** sit side by side under it at the same height (wider, so names are no
  longer cut short).
- Founder decisions on ED-72's open questions (2026-12-08): Technicians and Viewers keep no reports (`report:read`
  for the Administrator, the Asset manager and the Auditor only); the Auditor keeps exporting reports (`export:run`).
- **Reports overview, tidier summary** (founder 2026-12-08): one short line under the period picker (the dates, the
  previous period and the time; no "Days are counted in UTC" there); the details sit behind an info button next to
  **Summary** (days are counted in UTC; how the cards compare; what **Missing in stocktakes** counts) and the
  stocktake card has no extra hint line, so the six numbers line up; the change reads as a small pill (up arrow in the
  danger tone, down arrow in the success tone, grey when unchanged), "was 0 on ..." when the earlier value was 0 and
  "no change" when both are 0 (instead of "none ..."); tighter cards with tabular numbers, and a card hover that only
  changes the border. **All reports** is now one panel per group (the group name with its report count) with a row per
  report: icon, name, a one-line description and a chevron, in two balanced columns from tablet width (one on a phone),
  no more cut-off descriptions. Web only.

## 0.5.2 - released in 0.5.3 (2026-12-08) - Snipe-IT importer

Milestone M5, second release (M5-SNIPE-01..05); never tagged on its own: released with `v0.5.3`. Decision ED-71; verification [AUDIT.md](AUDIT.md)
B.69; user guide [15](guides/15-migrate-from-snipe-it.md); founder checklist
[m5-checklist.md](acceptance/m5-checklist.md#052-checklist-snipe-it-importer). Migration 0360.

### Added

- **Import from Snipe-IT** (M5-SNIPE-01..04): **Imports > Import from Snipe-IT** (also in Settings and the command
  palette; Administrators of the whole organisation, new permission `integration:manage`). Connect with the address and
  an API token or a saved connection, **Test connection** (assets the token can read, how long reading, history and
  files take, or a plain reason: token refused, not a Snipe-IT, certificate, private address...), choose the kinds,
  read from Snipe-IT with progress, a dry run of the whole move with a per-kind table (in Snipe-IT, read, would create,
  update, skip, problems with reasons) and the row review of the spreadsheet importer for people, locations, assets,
  licences and seats, then the import and its report (created, updated, skipped, problems per kind). Resume after a
  failure, cancel, reopen a running import at any time.
- **Every kind of Snipe-IT object** in dependency order: custom fields (as asset custom fields), status labels,
  suppliers (vendors), categories, manufacturers, models, departments, locations with their parents, users (as people;
  no logins), assets with their custom field values and check-outs, accessories, consumables, licences with their keys
  (stored encrypted, ED-66) and seats, maintenances (as repair records). Companies are counted and not imported.
  Chromebooks put into Snipe-IT by google2snipe come with their Google values as custom fields.
- **Check-out history** (optional, M5-SNIPE-03) from Snipe-IT's activity report into each asset's history at the
  original dates (a few requests instead of one per asset: about 42 minutes for 5,000 assets at 120 a minute saved),
  and **asset files** (optional; virus-scanned like uploads).
- **Re-runs update, never duplicate**: a crosswalk of what each Snipe-IT object became (`external_ref`, exported with
  the data export as `external_refs.csv`); assets carry `external_source = snipeit`.
- **Saved connections** (M5-SNIPE-05): list, test, edit, delete; the token is stored with the organisation's envelope
  encryption and never shown again; a one-off connection is deleted with its token when its import ends. API
  `/v1/integrations/connections` and `/v1/integrations/snipeit/...` (tag Integrations), problem code
  `integration-connection-missing`.
- **SSRF-safe outbound HTTP** for every request to an address a customer types (the importer now, webhooks later):
  private, loopback, link-local and cloud metadata addresses are refused, checked on the address actually connected
  to; a self-hosted installation can allow its own network (`OUTBOUND_PRIVATE_ALLOWLIST`, also `OUTBOUND_TIMEOUT_MS`,
  `SNIPEIT_MAX_FILE_BYTES`).

### Changed

- An import created by a Snipe-IT import (source `snipeit`) is run by it: the imports API answers 409
  `import-wrong-state` to edit, dry run, commit or cancel it directly; its rows can be reviewed as usual.
- **Files on a closed repair** (founder request 2026-12-08, ED-67 amendment, follow-up to AT-029): a completed or
  cancelled repair takes new files again, so the final invoice that arrives after the repair was closed can be
  attached next to the corrected cost. Adding needs `attachment:write` and `repair:manage` (Administrator, Asset
  manager, Technician); the API refuses it otherwise (`403`). The files of a closed repair can never be deleted, by
  anyone: the drawer shows no delete button there and the API answers `409` ("The repair is closed: its files are
  kept. Add a corrected file instead."). The drop zone of a closed repair says "Files added now are kept with the
  closed repair; they cannot be removed." An open repair is unchanged. Contract text of `createAttachment` and
  `archiveAttachment`; no migration.
- **Chromebooks from google2snipe get their department** (founder 2026-12-08, ED-71 amendment): the Snipe-IT
  importer reads the Google org unit path custom field and puts the asset in the department of that name
  (`/Students/Grade 5` -> "Students / Grade 5", created when missing), as the Google Admin CSV import does. The
  custom field keeps its value too; the root unit `/` sets no department. Only Administrators run the import, one
  run at a time; two Snipe-IT instances in one organisation share the `snipeit` source (both kept as built).

### Fixed

- The repair drawer's footer (founder report 2026-12-08): the hint "To delete a repair logged by mistake, cancel it
  first." has its own full-width line above the buttons; it was squeezed into a narrow column beside them and, on a
  narrow window, spilled out of the drawer onto the dimmed page. Drawer footers now wrap their buttons onto a second
  line when they do not fit (all drawers). Mock e2e checks at 1280 and 390 px. Then (founder, same day) **Edit** moved to the
  drawer's header next to the title, so the footer keeps the repair's actions on one line: Start work and Cancel repair
  on the left, **Close repair** on the right.

## 0.5.1 - 2026-12-07 - Software licences (with the 0.4.0 Cloud beta pieces and 0.3.7)

Milestone M5, first release (M5-LIC-01..04), tagged `v0.5.1`. It also releases the work listed below under 0.4.0 and
0.3.7: those were built on `main` but never tagged on their own (they share `main` with this release), so `v0.5.1` is
their release too. The external test report of 2026-12-04 (48 findings, ED-67 to ED-70, AUDIT B.65 to B.68,
[triage](acceptance/bug-report-2026-12-04-triage.md)) is fixed in this release. Decision ED-66; verification
[AUDIT.md](AUDIT.md) B.63; user guide [14](guides/14-software-licences.md); founder checklist
[m5-checklist.md](acceptance/m5-checklist.md#051-checklist-software-licences).

### Added

- **Software licences** (M5-LIC-01, M5-LIC-04): a **Licences** page with the product, publisher, vendor, seats used of
  seats owned, expiry and whether a key is stored; filters **Expiring** (30, 60 or 90 days), **Expired only**,
  **Over-assigned only**, **With free seats** and vendor; **New licence** with product, seats, publisher, vendor,
  licence category, order number, purchase date and cost, expiry date, licensed to, notes and the licence key. API
  `GET/POST /v1/licenses`, `GET/PATCH/DELETE /v1/licenses/{id}`, audited, with outbox events.
- **The licence key, kept secret** (ED-66): stored encrypted with the organisation's envelope encryption, never in a
  list, a read, the audit log, an event or the data export; **Show key** (`POST /v1/licenses/{id}/reveal-key`) for the
  Administrator and the Asset manager only (new permission `license:reveal`), every time recorded in the audit log.
- **Seats** (M5-LIC-02): give a seat to a person or a device, free it, give it to somebody else in one step, with the
  history; never more seats than the licence has, also when many people assign at the same moment (409
  `no-free-seat`); a holder has at most one seat of a licence; lowering the seats at a renewal marks the licence
  **Over-assigned** until seats are freed. A **Licences** card on the asset and person pages
  (`GET /v1/assets/{id}/license-seats`, `GET /v1/people/{id}/license-seats`).
- **Expiry and warranty alerts** (M5-LIC-03): licences 60, 30 and 7 days before they end and asset warranties 30 days
  before (Settings > Organisation > **Expiry alerts**, `GET/PUT /v1/settings/expiry-alerts`), once per lead time and
  date, in the bell and the daily email digest (notification types **Licence expiring**, **Warranty ending**); a
  renewal re-arms them. Daily job `expiry.alerts`; `cli alerts:expiry --slug <slug>` runs it now.
- **Import licences and licence seats** (M5-LIC-04): two import types and templates; the key is imported encrypted and
  shows as `[hidden]` in the results and the error file; seats by licence name and a person's email or employee
  number or a device's tag or serial.
- Categories can be of kind **Licence** on the web (Settings > Categories).
- **New publisher** and **New manufacturer** without leaving the form (founder request 2026-12-07): a button next to
  **Publisher** in the licence form and next to **Manufacturer** in the model form (Settings > Models) opens a small
  dialog asking for the name, creates the manufacturer (`POST /v1/manufacturers`, no API change) and chooses it in the
  field, focus back on the field; a name already in use is refused on the dialog's field. Shown only to people who may
  change the catalogue (`catalog:manage`), as **New category** in the accessory and consumable form (ED-43).
- **Demo licences in the demo data**: 13 licences per demo organisation (Acme, Globex) with publishers, vendors,
  licence categories, costs, fake keys (`DEMO-...`, encrypted like any key) and seats for demo people and computers,
  including freed seats in the history; one expiring in 20 days (Adobe Creative Cloud), one expired (Zoom Workplace
  Pro), one full (AutoCAD LT) and one over-assigned (Visual Studio Professional 2022); two loaner Chromebooks get a
  warranty ending within 30 days. Dates are relative to the day of seeding. An existing demo stack gets them on its
  next `docker compose up -d --build` (added by name, never duplicated, edits kept).
- **Licences on the phone** (founder decision 2026-12-07; Expo Go, no new package, no API change): a scanned or opened
  asset's card shows a **Licences** section when it holds seats (product, publisher, **Expired** / **Expiring soon**
  as on the web, "since <date>"; nothing when it holds none, a quiet "No licences" for people who can add one); a
  small **person** view (from **Licences** next to the loan desk's borrower and **Licences of <name>** under the
  card's holder) lists a person's seats the same way. With `license:manage` (Asset manager, Administrator) **Add
  licence** opens a bottom sheet: search, "40 of 60 seats used", full and over-assigned licences (and ones already
  held) disabled with the reason, then **Give a seat to <holder>**; each seat has **Free seat** with a confirm. Both go
  through the retry queue like every phone write (one `Idempotency-Key`, sent exactly once, saved on the phone when
  there is no answer); a refusal is never queued and is shown plainly (no free seat: the API's own words); **Undo**
  for 10 seconds after a seat was given or freed; the list is read again after each write. Noted for later, on
  request: a licence list on the phone (M5-LIC-05) and **Show key** on the phone (M5-LIC-06, held back).

### Changed

- Permissions: every built-in role gets `license:read`; the Asset manager also `license:manage` and `license:reveal`
  (existing organisations are updated by migration 0300). Managing licences and showing a key need an
  organisation-wide role; a role limited to a site reads the licences and only the seats of its own people and
  devices.
- A category, manufacturer or vendor still used by a licence cannot be archived (`usage.licenses`).
- The full data export (ED-63) includes `licenses.csv` and `license_seats.csv` (never the keys).
- Contract: tag Licenses, 14 new operations (262 in all), problem code `no-free-seat`, import entity types `license`
  and `license_seat`.
- The **Licences** list shows the **Publisher** column at every width (it was hidden below a very wide window) and
  has a **Publisher** filter next to **Vendor** (`manufacturer_id`, no API change) (AUDIT B.64).
- Dates in notification texts (the bell, the notification emails and the daily digest) are written as the screens
  write them: "Zoom Pro ends on Dec 17, 2026" instead of "2026-12-17", for licence expiry, warranty end and loan
  due / overdue alerts (B.64). Notifications already delivered keep their text.
- The uploaded file of a **licence** import (it holds the keys in clear until the import's 30-day retention removes
  it) is downloadable only by people who may show keys (`license:reveal`): `GET /v1/attachments/{id}` and the
  attachment list answer `download_url: null` to everyone else (B.64). Other import files are unchanged.
- External bug report of 2026-12-04, founder decisions of 2026-12-07 on custody, inventory and data integrity (ED-67
  amendment, AUDIT B.65, [triage](acceptance/bug-report-2026-12-04-triage.md)):
  - **Check out warns about an open repair** (AT-014): the web's Check out dialog (one asset or a selection, naming
    the tags) and the phone's check-out sheet say "This asset has an open repair (logged <date>: <title>). Check it
    out anyway?", the web with a link to the repair. The check-out stays allowed; an In-repair status still refuses
    it (`409 asset-not-deployable`). Shown to roles that may read repairs.
  - **Repairs can be edited and deleted on the web** (AT-029): **Edit** in the repair drawer (kind, date, what,
    details, supplier, ticket, cost, and the asset status when done for an open repair that moved the asset) and
    **Delete** for a completed or cancelled repair, after a confirmation (cancel a repair logged by mistake first),
    for `repair:manage`. The existing `PATCH` and `DELETE` of the API, audited; a closed repair keeps its status.
  - **A consumable or accessory with stock on hand is not archived** (AT-034): `409` with the new problem code
    `stock-on-hand` (`qty_on_hand`): write off or correct the stock to 0 first (a consumable's count or correction,
    an accessory's total). Units checked out still refuse an accessory's archive as before (`conflict`).
  - **Imports: unknown locations are errors by default once the organisation has a location** (AT-036): a new asset
    or people import (Google Admin preset included) gets `references.location: must_exist` when the organisation
    already has a location; its first import still creates them. The value step says why and keeps **Create all
    that are missing** one click away; a choice in the request or a saved template wins (a template's policies now
    merge kind by kind).
  - AT-001 (Retired without Dispose, ED-32) and AT-013 (equal serials allowed for assets made by hand, ED-35) are
    kept as they are.
- **Sign-in lockout** (AT-009, ED-68 amendment, founder decision 2026-12-07): failed passwords are counted over any 15
  minutes instead of fixed quarter-hours, and a lock ends 15 minutes after the last failure. 5 failures lock a login
  **for the address they came from only**, so somebody who knows an e-mail address can no longer lock its owner out;
  50 failures from all addresses together lock the login everywhere (new setting
  `LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES`, default 50); 30 failures from one address block that address as
  before. A password reset ends the locks at once. The API answers are unchanged (`429 account-locked` /
  `too-many-requests` with `Retry-After`).
- **No new role limited to a company** (AT-010, founder decision 2026-12-07): `POST /v1/users`, `PATCH /v1/users/{id}`
  and `POST /v1/users/{id}/role-assignments` answer `422` with field code `company-scope-not-supported` ("Company-limited
  access is not available yet; grant the role for the whole organisation or a location."). A company grant a login
  already has keeps working, as the whole organisation; changing its role on the Users screen grants the new role
  organisation-wide (the same access). The web never offered company access for a new grant.
- **Roles written down** (AT-028, founder kept the Technician's rights): guide 07 has a table of what the
  Administrator, Asset manager, Technician, Auditor and Viewer may do, and how passwords and the lockout work.

### Fixed

- **Licence keys shown during a licence import** (AUDIT B.64, step 19 of the 0.5.1 checklist): **Match columns**
  showed the key column's values in **Examples** and **First rows of your file**, and `GET /v1/imports/{id}` kept
  returning them in `profile[].samples` and `samples` after the commit. Now a licence import masks, for every role,
  the column mapped to the licence key and every column whose header names a key ("Key", "Product key", "Licence
  key", "Serial", "Serial key", "Activation key", any header with the word "key"), whatever it is mapped to: the
  examples, the first rows, the row reports, the error report and the values of the column show `[hidden]`. The
  stored samples are masked from the analysis on and again when the import is committed, cancelled or fails; the
  importer's copy of the rows loses every such cell at the commit.
- Singular and plural in the licence texts: "The only seat is in use. Free it first.", "2 of 1 seat used", "Free 1
  seat", "1 seat is in use" (were "All 1 seats are in use", "Free 1 seat(s)"), on the licence page, the seat
  dialogs, the `no-free-seat` problem detail and the licence expiry notification.

From the external test report of 2026-12-04 (build `94505e9`), custody, inventory and data integrity; triage
[bug-report-2026-12-04-triage.md](acceptance/bug-report-2026-12-04-triage.md), decision ED-67, verification
[AUDIT.md](AUDIT.md) B.65.

- **A loaned device checked in from the asset page goes back to its pool's home location** (AT-003), as a return at
  the loaner desk does; a place chosen in the dialog still wins. The check-in dialog leaves **Location now** empty for
  a loaned device and says where it goes.
- **An export with a filter the list does not know is refused** (AT-006): `422` with `code: unknown-filter` at
  `/filters/<name>`, instead of a file of every row.
- **The loaner desk counts returns correctly** (AT-025): "1 device returned" after one return, also when devices were
  lent before switching to Return.
- **The stocktake finish dialog explains the ignored number** (AT-026): "Ignored: 6 missing, 1 found here but not
  expected or not known."
- The asset form warns when the warranty ends before the purchase date, and still saves (AT-021); the people form
  refuses a phone such as "abc" (AT-022).
- Error messages: a malformed id names its parameter (`path:id`, AT-016); a duplicate tag is named as it is stored,
  not as typed (AT-017).
- Labels print a Latin letter outside the PDF font as its base letter (`Ą` -> `A`, `Ł` -> `L`) instead of `?`
  (AT-035); CJK, Cyrillic and emoji still print as `?`.
- The phone's Home tile and Assets chip "In repair" are named **Not deployable**, as on the web: they count every
  status that blocks check-out, Broken too (AT-033).
- Contract text of `createExport` and `checkinAsset`; no API shape, schema or migration change.

From the external bug report of 2026-12-04, security group ([triage](acceptance/bug-report-2026-12-04-triage.md),
[AUDIT.md](AUDIT.md) B.66, ED-68).

- **Sign out all other devices** on Account > Security (AT-031): one button, after a confirmation that says how many
  browsers and phones it ends, signs out every session but this one (the existing `DELETE /v1/auth/sessions`); it
  shows only when another device is signed in.
- **Users page, read-only notice** (AT-018): it now says that inviting people and changing their roles needs a role
  that manages users, such as Administrator (the demo `admin@` is an Asset manager).

From the external bug report of 2026-12-04 ([triage](acceptance/bug-report-2026-12-04-triage.md), AUDIT B.67), web
screens:

- **Search (Ctrl+K)** (AT-004): finds people and locations, and accessories and consumables by name (each for those
  who may read them); "No results found." no longer appears next to results ("Searching..." while a search is out);
  **Open asset** for a typed tag is offered only until the search has answered: a known tag is then a result, an
  unknown one is not offered.
- **The asset page after Edit** (AT-005) shows the saved name, serial and notes at once, without a reload.
- **The assets list keeps its place** (AT-019): search, filters, sort and page are in the address, so a reload, Back
  from an asset or a copied link opens the same rows (ED-69).
- **The tag hint on New asset** (AT-020) names the real prefix ("Prefix: LAP"), or says the prefix comes from the
  category still to be chosen; never an empty "Prefix:".
- **Columns and density of the assets list** (AT-024) are remembered in this browser (forgotten on Switch
  organisation); a saved view still brings its own columns (ED-69).
- **The low-stock banner** (AT-027) counts the rows of the page it is on and names low and out of stock apart ("On
  this page: 1 low on stock, 1 out of stock.").
- **"API unreachable" on a hard reload** (AT-032): the local static server's proxy (`serve-static.mjs --proxy`, the
  text's source; not used by the hosted product) opens a fresh connection per request and tries a GET once more; the
  app's first session check waits out one missed answer before saying it could not check the session.
- **Loaners, Overdue loans** (AT-043): the device shows its tag and, below, its name; no stray comma.
- **The asset page's breadcrumb** (AT-044) reads "Assets > LAP00040" instead of "Assets > Asset".
- **A tab icon** (AT-046): `favicon.ico`, an SVG icon and an Apple touch icon from the placeholder brand mark
  (founder item F-15).
- **Layout on phones and tablets** (AUDIT B.68, ED-70; checked at 360 to 1280 px):
  - A long asset name (AT-007) ends in an ellipsis in the assets list (whole name as tooltip) and wraps in the
    asset page's title; it no longer widens the table or the page.
  - Assets list on a phone (AT-037): only the search shows, the other filters fold behind **Filters**; below 768 px
    tables no longer scroll inside the page.
  - Row actions (AT-038) such as **Check out** on Stock and **Continue** / **View** on Imports stay at the table's
    edge while it scrolls sideways.
  - A table header no longer covers the top bar when the page scrolls (AT-039, Repairs).
  - Tab labels stay on one line; a strip that does not fit scrolls sideways (AT-040, the stocktake tabs).
  - From 1024 to 1279 px the sidebar starts as the icon rail; expanding it there is remembered for that width range
    (AT-041).
  - The notifications drawer is tighter on a phone and on a short window, so several notifications fit (AT-042).
  - Dialogs keep their title and close button in view while a long form scrolls (AT-045, New accessory).
  - On a phone the top bar shows the page's name whole after a back arrow, and the theme choice is in the user menu
    (AT-047).
  - Hints in tag fields are in the normal face and end in an ellipsis if still too long (AT-048, loaner desk).

- **The Scan button stays centred when a tab is hidden** (founder report 2026-12-07: the Scan button stays centred
  when a tab is hidden, e.g. for a Viewer; AUDIT B.49 note). On the phone app a Viewer has no **Loaners** tab, and the
  four remaining slots put the raised Scan button about 62% across the bar. The bar is now laid out as left group,
  Scan, right group: Scan takes a fifth of the bar in the middle and each side half of the rest, its tabs sharing it
  evenly (Home, Assets | Scan | Me for a Viewer; a side with no tab stays empty). With all five tabs every slot is a
  fifth of the bar, as before. The Loaners tab stays hidden without `loaner:checkout`.

### Security

- Licence keys: envelope-encrypted per organisation and licence, revealed only with `license:reveal`, audited as a
  sensitive read, `Cache-Control: no-store`.
- **Security headers on every API answer** (AT-008, ED-68): `Content-Security-Policy: default-src 'none';
  frame-ancestors 'none'`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer` next to SR-09's `no-store` and
  `nosniff`, unless a route sets its own (file downloads keep their stricter set). HSTS stays with the TLS edge.
- **Attachment names are stored sanitised** (AT-011, ED-68): `POST /v1/attachments` keeps the name the way downloads
  already send it (control characters, path separators, `:*?"<>|` and bidi overrides become `_`, no leading dots) and
  answers the stored name, so no export, mail or tool ever reads `../` or a line break from it. Existing names are
  left as they are (every reader already sanitises).
- **Passwords made of a short repeated pattern or a plain sequence are refused** (AT-015, founder decision
  2026-12-07): `Aa1!Aa1!Aa1!`, `abcabcabcabc`, `123456789012`, `qwertyuiop12` and the like answer `422` at `/password`
  with code `repetitive` ("This password repeats a short pattern or a simple sequence. Use a longer passphrase."), on
  invitation acceptance and password reset, next to the length rule and the breached-password list; still no rules
  about capitals or digits, and passphrases such as "correct horse battery staple" pass. Existing passwords are not
  affected until they are changed. `GET /v1/auth/password-policy` lists `repetitive` in `rejection_codes`.

### Notes

- The Free plan's limit of 25 licences (plan 8.2) is not enforced yet: it comes with billing (M6).
- Migration 0300 (expand-only, passes the migration classifier of ED-64).

---

## 0.4.0 - released in 0.5.1 (2026-12-07) - Cloud beta, first pieces

Milestone M4 (Cloud beta, plan decision 29). Never tagged on its own: released with `v0.5.1`. The rest of M4 (cloud
servers, backups, monitoring, production settings, DPDP) waits for the founder's cloud account and domain.

### Added

- **Safe database upgrades: the migration classifier** (M4-REL-03, ED-64; [AUDIT.md](AUDIT.md) B.61): during a deploy
  the previous version keeps running against the new database for a few minutes, so every database change must keep
  it working. CI now checks every new migration (after 0260) and fails one that would break the previous version
  (dropping or renaming something, a new NOT NULL or narrower rule on existing data, a revoked privilege, ...) unless
  it is marked as a planned "contract" step whose earlier "expand" step and release are named and checked against
  the release tags; the failure says how to split the change (developer guide, "Writing migrations: expand and
  contract"). A nightly **upgrade test** runs the previous release's api, worker and scheduler against the new
  database: sign in, list assets, check out and in. No change to the app; the pre-upgrade backup prompt and rollback
  wait for the Self-hosted edition.
- **Full data export** (M4-SHA-02, ED-63; branch `worktree-agent-aba612b4818da9641`, [AUDIT.md](AUDIT.md) B.59): **Settings >
  Data export** lets an Administrator of the whole organisation download everything as one zip file: `README.md`,
  `manifest.json` (versions, created at, row counts), a spreadsheet (CSV) and a JSON list of every kind of record (36
  in all: assets with their custom fields, categories, manufacturers, models, status labels, vendors, locations,
  departments, people, users without any password or secret, roles and role assignments, check-outs and loans, loaner
  pools, repairs, accessories, consumables, stock movements, stocktakes, saved views, attachments, the audit log of the
  last 365 days, notification rules and preferences, the organisation's settings), files ready for the **Import**
  wizard (locations, departments, people, assets: they import into a new organisation and come out the same), and the
  original files and pictures. The screen explains what is and is never included, shows the progress, and keeps the
  history with **Download**. The requester gets a notification and an email when the file is ready; each download is
  a two-minute signed link and is recorded in the audit log; files are deleted after 7 days
  (`DATA_EXPORT_RETENTION_DAYS`). One export at a time per organisation. Location administrators, other roles and API
  keys cannot export. In the web mock too. User guide [13](guides/13-export-all-your-data.md), including how to answer a
  personal-data request (DPDP).
- **API** (contract through `gen.mjs`, tag Organisation, 4 operations; migration **0260**): `POST /v1/data-exports`,
  `GET /v1/data-exports`, `GET /v1/data-exports/{id}`, `POST /v1/data-exports/{id}/download`; jobs `data_export.run`
  and `data_export.sweep` (hourly); notification types `data_export.ready` and `data_export.failed` (email by default).
- **Retention, offboarding and erasure** (M4-DB-02, ED-62; [AUDIT.md](AUDIT.md) B.58; runbook
  [engineering/database-roles.md](engineering/database-roles.md) section 4; migration **0241**): a fifth database role,
  **`app_retention`** (its own PgBouncer pool, **`RETENTION_DATABASE_URL`**, the scheduler only), does everything that
  removes data, each step recorded in the operator console's **Audit log**:
  - the scheduler's daily partition job now also **drops the months past retention**: audit log after
    **`AUDIT_LOG_RETENTION_MONTHS`** (default 36), asset history after **`ASSET_HISTORY_RETENTION_MONTHS`** (default 84);
  - **`cli tenant:purge --slug <slug> --confirm <slug>`**: the offboarding purge of a **suspended** organisation
    (an active one is refused): its stored files (export archives included), every row, its sign-ins and its
    directory entry, in one transaction;
  - **`cli person:erase --slug <slug> --person <id or email> --confirm <the same>`**: erases one person on request
    (DPDP Act): sign-ins and personal rows deleted, the person and the login renamed "Erased person" with every
    personal field emptied, custody, history and the audit log kept; the organisation's existing full data
    export archives deleted too (they contain the person; refused while an export runs); the organisation's only
    administrator is refused;
  - **`cli retention:run`**: the partition drop, now.
- **First-run set-up guide** (M4-TOPS-03, ED-60; branch `worktree-agent-a9aa1e3a25dee26d1`, [AUDIT.md](AUDIT.md) B.56): when the
  invited owner of a new organisation signs in for the first time, the web takes them to **Settings > Set-up guide**:
  five short steps (organisation name, currency, invite your team, import your spreadsheet, print your first labels),
  each one skippable, in any order. The name and currency are saved there; **Invite a teammate** is the invitation form
  of Settings > Users; the import and label steps lead into the import wizard (with its templates) and the asset list.
  The dashboard shows a **Finish setting up** card with the progress while the guide is open, with **Hide**; Settings >
  Set-up guide opens it again at any time. Administrators of the whole organisation only (the new permission
  `organisation:manage`, held by the Administrator role); other roles and location administrators never see it.
  Organisations that existed before 0.4.0 and the demo data are not offered the guide (an administrator can still
  open it).
- **Settings > Organisation**: an Administrator now changes the organisation's **name** and **currency** there
  (amounts already entered keep their currency; nothing is converted).
- **Activation events** for the beta metrics (plan decision 20): the organisation's first asset, its 100th asset (not
  archived) and its first label sheet are recorded once, by whatever path causes them (form, import, phone, quick
  create; the label worker), together with when the guide was started, completed or hidden. The operator console's
  organisation list shows them in a new **Activation** column (set-up status and the dates reached); the console still
  reads only control-plane tables: the system copies the timestamps with the counts.
- **API** (contract through `gen.mjs`, tag Organisation, 6 operations; migration **0233**): `GET /v1/onboarding`,
  `POST /v1/onboarding/start`, `POST /v1/onboarding/dismiss`, `PUT /v1/onboarding/steps/{step}`,
  `GET/PUT /v1/settings/organisation` (`If-Match`, audited `tenant.updated`); the operator organisation gains
  `activation` and `setup_guide`. In the web mock too (the owner invitation `inv-owner` of the fresh organisation
  "Riverside School").
- **Switch organisation** (M4-TOPS-02, ED-59; branch `m4-switch-organisation`, [AUDIT.md](AUDIT.md) B.55): a person
  whose email has sign-ins in several organisations switches between them from the web's user menu and from the
  phone's Me tab (the Organisation row). Only their own organisations are listed; with one organisation there is no
  Switch. No password is asked; when the other organisation's sign-in has two-step verification, its own code (or one
  of its recovery codes) is. The web opens a new session there (the previous one ends), forgets what the browser kept
  of the previous organisation, reloads its other tabs and starts at the dashboard; the phone takes a new sign-in for
  the same device, clears what it held in memory and lands on Home. The user menu now names the current organisation.
- **API** (contract through `gen.mjs`): `GET /v1/auth/organisations`, `POST /v1/auth/switch` (browser
  session, new cookie and CSRF token), `POST /v1/auth/mobile/switch` (the phone's access token, a new token pair).
  Audited in both organisations (`auth.organisation.switched_out` / `auth.organisation.switched_in`, linked by the
  request id, neither naming the other organisation) and once in the control-plane security log. In the web mock
  too (the multi-organisation demo account: Acme Schools without, Globex Clinics with a code).
- **Operator console** (M4-TOPS-01, ED-58; branch `worktree-agent-a49f9e1c9a16f0bcf`, [AUDIT.md](AUDIT.md) B.54, runbook
  [engineering/operator-console.md](engineering/operator-console.md); web `/operator`): our own staff sign in apart from every organisation, with email, password and
  the authenticator code every time, and get a short session (15 minutes idle, 4 hours at most). The list shows every
  organisation with its plan (**Beta** until billing), status, active assets, users, first owner (invitation pending or
  accepted) and creation date, with a search. **New organisation** creates it through the same bootstrap as the CLI
  and mails the owner an invitation; **Resend invitation** while the owner has not accepted; **Suspend** (every
  sign-in, request and background job of the organisation refused, nothing deleted) and **Reactivate**, both with a
  confirmation; the **Audit log** lists every operator action and sign-in attempt with the operator, the organisation,
  the time and the IP.
- **No tenant data in the console**: it runs as its own database role, which may read only the operator tables and the
  list of organisations; the counts are taken by the system and stored as numbers. Tests prove the role cannot read an
  asset, a person, a file, an audit row or a session.
- **CLI** `operator:create`, `operator:reset`, `operator:disable`, `operator:list`: the only way an operator account
  comes to exist (a generated password and authenticator key, shown once).
- **API** `/v1/operator/*` (tag Operator, 9 operations, scheme `operatorSession`; migration **0232**, database role
  **`app_operator`**, variable **`OPERATOR_DATABASE_URL`**): sign-in, sign-out, me, organisations (list, create, resend invitation,
  suspend, reactivate), audit events. A tenant session or API key is refused there, and an operator session on every
  tenant route.

### Changed

- **Phone: Switch organisation opens as a pop-up sheet** (founder request 2026-12-04; [AUDIT.md](AUDIT.md) B.55): on
  **Me**, **Switch** on the Organisation row opens a bottom sheet over Me (React Native's own `Modal`, so Expo Go as
  before) instead of a card inside the page: a dimmed backdrop, a rounded sheet with a handle, the title and **Close**,
  at most 85% of the screen and scrolling when taller, the code field kept above the keyboard. Same content and states
  as before (the list, the code step with both methods, a wrong code, the queue block with **Open the queue**, which
  closes the sheet, errors, **Cancel**). The backdrop, **Close**, **Cancel** and Android's back close it, none of them
  while a switch is being sent; it closes after the switch as the app moves to Home. Screen readers start on its title
  and stay inside it; with Reduce motion it appears without sliding. `SwitchOrganisationCard` is now
  `SwitchOrganisationSheet`.
- **Phone: the picker's clear button reads Remove instead of None** (founder request 2026-12-04): an optional picker
  (Transfer's **Physical destination (optional)**, Create asset's **Model** and **Location (optional)**) shows
  **Remove** with an x icon next to **Change** (a 48 dp pill; a screen reader hears "Remove Floor 1"), which empties the
  field and shows its search with the placeholder again. "None" and "No model" are gone; `SearchPicker`'s per-call
  `clearLabel` is now the `clearable` switch, so every optional picker reads the same.
- The storage port has `writeFile` (a file streamed from disk into storage, for archives of any size; S3 one PUT with a
  known length, the local driver copies and renames), and the tenancy module `withSeparateTenantTx` (a short tenant
  transaction of its own beside a long one, for a job's progress). Settings > Organisation links to Data export.
  Settings > Notification rules and the preferences list the two data-export types.
- **Database roles: the retention role owns the monthly partitions** (M4-DB-02, ED-62): `app.ensure_partitions` hands
  every new month of `audit_log` and `asset_history` to `app_retention` (the existing ones too, in migration 0241), so
  that it alone can drop them; `app_owner` becomes a member of `app_retention` (`01-roles.sql`). Every tenant table
  created later is granted to it by `app.apply_tenant_conventions`. `docker compose up -d --build` upgrades a running
  stack as for the sign-in role; elsewhere run `01-roles.sql` as the superuser first (migration 0241 refuses without
  the role or the membership).
- **Database roles: the sign-in has its own role** (M4-DB-01, ED-61, closing ED-05; [AUDIT.md](AUDIT.md) B.57; runbook
  [engineering/database-roles.md](engineering/database-roles.md); migration **0240**): a fourth login role,
  **`app_identity`**, with its own PgBouncer pool and the variable **`IDENTITY_DATABASE_URL`** (the api only; the api
  refuses to start without it), holds the sign-in tables (passwords, sessions, phone tokens, MFA, throttling, reset and
  invitation tokens, API-key lookups). Created by `01-roles.sql` like the others; `docker compose up -d --build`
  upgrades a running stack (the roles script, the PgBouncer reload and the migration run on every `up`); elsewhere run
  the script as the superuser first (migration 0240 refuses to run without the role). The CLI's `tenant:create` and
  `seed` need the variable too. Nothing changes for people: sign-in, sessions, the phone, two-step verification,
  Switch organisation and the operator console work as before (tested).
- `/readyz` on the api also checks the sign-in pool (`identity_db`), so a role missing from PgBouncer shows before
  the first sign-in. A keyed stocktake scan counts a scan-resolve miss in its own short transaction (it is no longer
  rolled back with a request that fails).
- Settings > Organisation shows the plan from the entitlements, the same as the operator console: **Beta** for every
  organisation until billing (M6), instead of the stored placeholder "free" (`GET /v1/auth/me` `tenant.plan`).
- Docker Compose: a one-shot `pgbouncer-reload` tells a running PgBouncer to re-read its config and user list on every
  `up` (the api waits for it), so a new database role such as `app_operator` works without restarting PgBouncer by
  hand (founder report 2026-12-03: "Something went wrong on our side" at the operator sign-in, SASL authentication failed).
- The phone's retry queue sends only with the sign-in it was opened for: after a switch nothing queued in the
  previous organisation can go out with the new organisation's token; a switch is refused while anything waits
  ("N actions are waiting to be sent"). A request or token refresh still on its way when the phone switches never
  signs it out of the new organisation.
- Signing out of the phone now also forgets Home's last counts (kept per organisation before; now gone with the rest
  of the sign-in's memory).
- **Database roles**: a third role, `app_operator`, created by `docker/postgres/init/01-roles.sql`, with its own
  PgBouncer pool. Docker Compose now re-applies that script on every `up` (one-shot `postgres-roles` service), so an
  existing local database gets the role before migration 0232, which refuses to run without it. Elsewhere: run the
  script as the superuser first (runbook).
- `bootstrapTenant` (operator console, `cli tenant:create`) now opens the set-up guide of every organisation it
  creates; the demo seed passes `offerSetupGuide: false`. The custody and file settings share the organisation's
  version with its name and currency: a rename makes their old ETag stale (`412`, re-read and retry).
- The role audit (`schema:lint`) checks the exact privileges of `app_operator` and that `app_user` has none on the
  operator tables. `bootstrapTenant` takes an optional `onCreated` hook run in its transaction. Entitlements carry the
  plan (`beta`). The tenant sign-in never redirects to `/operator`.

### Fixed

Found by the automated run of the 0.4.0 checklist ([AUDIT.md](AUDIT.md) B.60, operator step 17 and data export step 6).

- **A suspended organisation now says so, in the same words everywhere** (ED-58). The API answers its own problem code,
  **`403 tenant-inactive`** ("This workspace is not active. Contact your administrator."), to a sign-in whose password
  was right and to every request of the organisation's browser sessions (however they began: by signing in or by
  accepting an invitation), phone tokens (the refresh too, which used to sign the phone out with `401
  device-signed-out`) and API keys; the credentials are kept, so a reactivation lets them in again. Only **sign-out**
  still works for a session or phone of a suspended organisation (it used to be refused, so the session came back to
  life on reactivation), and `GET /v1/auth/me` of a browser session carries the session's CSRF token with the problem
  so a reloaded page can sign out.
  - **Web:** the sign-in page, the organisation choice and the two-step step show "This workspace is not active.
    Contact your administrator." (no request id) instead of "You do not have access to this."; an open session (a
    reload, or the next request of an open page) shows a full page **This workspace is not active** / "Contact your
    administrator." with **Sign out**, instead of "We could not check your session. The server did not answer.";
    accepting an invitation to a suspended organisation says the same. Other `403`s keep the generic sentence.
  - **Phone:** the signed-in area gives way to **This workspace is not active** with **Sign out** (never a network
    error), the phone stays signed in and comes back by itself after a reactivation (when the app returns to the
    front); signing in says the same sentence; queued actions stay queued until then.
- **One size for one file:** the data export's mail and bell said "147 KB" where the screen said "150 KB" (1024 vs
  1000). The mail and the bell now use the web's rule (decimal units, 1 KB = 1000 bytes, the same rounding).
- **The phone's Home counts answer in tens of milliseconds again** (`GET /v1/assets/summary`, ED-55; found by the
  nightly Performance budgets run, [AUDIT.md](AUDIT.md) B.49 note 2026-12-07). With 50,000 assets it took about
  0.8-1 s (p95 994.5 ms on the runner, budget 500 ms): its custody counts were checked once per asset and the
  database compiled the statement on every call. Each count is now the asset list's own count statement, so the
  numbers still equal the list totals: p95 792.6 ms > **43.6 ms** at 50,000 assets. No API or migration change;
  `GET /v1/assets` was not affected.

### Security

- **Security review before the Cloud beta** (M4-SHA-04, ED-65; [AUDIT.md](AUDIT.md) B.62; the findings and the ASVS L2
  self-assessment in [engineering/security-review-2026-12.md](engineering/security-review-2026-12.md); migration
  **0280**; no API contract change). Fixed:
  - **An email changed by an administrator is not proven** (High): saving a new address for a user signs that user
    out everywhere (your own session too, if it is your address) and removes the login's password and its open
    reset and invitation links; the user comes back through **Forgot password** at the new address (an invited user:
    **Resend invitation**). Before, an administrator could set their address to someone's in another organisation
    and then **Switch organisation** into that person's login.
  - **A data export is never listed, read or downloaded with an API key**, not only never requested with one.
  - **An export's list and download follow the list's read permission** at the time of the request (an API key of
    the requester with fewer scopes no longer reaches it).
  - **A label sheet's logo must be a picture the person can see** (inside a location-scoped user's sites).
  - **The phone never connects to a server by itself**: an `assettracker://connect` link or a setup QR only fills in
    the address, with a warning; **Continue** connects and signs out of the previous server there.
  - **The web app cannot be framed by another site**: the edge headers are written once
    (`apps/web/scripts/lib/security-headers.mjs`: `frame-ancestors 'none'`, `X-Frame-Options: DENY`, nosniff, referrer
    and permissions policy) for CloudFront and Caddy to copy.
  - **API answers are `no-store` and `nosniff`** unless a route says otherwise.
  - **Import**: a number cell is read in linear time (one hostile cell used to take a third of a second), and an XLSX
    text longer than any cell is refused while it streams in (a small file could exhaust the worker's memory).
  - **Logs**: invitation and signed-file link secrets in a request path are masked in request logs, trace span names
    and error logs; sort keys and import value maps accept their own keys only (`?sort=constructor` is a 400, not a 500).
- **The runtime role still cannot delete the record** (M4-DB-02): `app_user` is refused DELETE and TRUNCATE on the
  audit log and the asset history and cannot drop a partition (tested); the retention role cannot insert into or
  rewrite the audit log either. The role audit now also checks the retention role's exact privileges (from the
  catalogue), that it owns exactly the monthly partitions, and that `app_user` is a member of no role.
- **No tenant query can reach a password, session or token any more** (M4-DB-01): the runtime role `app_user`, which
  every tenant query of the api, worker and scheduler runs as, is refused (`permission denied`) on every sign-in table
  and keeps only reading (and creating) the list of organisations; the new sign-in role cannot read any tenant table.
  A flaw in a tenant query can therefore neither read a password hash nor forge a sign-in of any organisation. The
  role audit (`schema:lint`, every `migrate`) checks both roles' exact privileges, in both directions.
- A switch reaches only a login of the same email that the person took up themselves (it has a password), whose user
  and organisation are active and that is not locked; everything else answers like an organisation that does not
  exist. The new sign-in keeps the end time of the one it replaces. Not available on an organisation's own hostname.

## 0.3.7 - released in 0.5.1 (2026-12-07) - Scan with the camera in the web app

Story M3-WEB-01, branch from `main` (`1f85655`); never tagged on its own: released with `v0.5.1`. Decision ED-57. **No API change** (contract,
`API.md` and migrations untouched). New web dependencies: `barcode-detector` 3.2.5 and `zxing-wasm` 3.1.8 (the
WebAssembly decoder it uses; the same versions `expo-camera` already brings for the phone app's web build).
Verification: [AUDIT.md](AUDIT.md) B.53.

### Added

- **Scan with camera** in the web app, next to every scan field: the **Scan assets** panel (from the top bar's scan
  button, so also on a phone or tablet browser), **stocktake counting**, and the **loan desk** (Lend and Return). It
  opens the laptop webcam or the device camera with a live preview and "Point the camera at the label", reads QR,
  Code128, DataMatrix, Code39 and EAN-13 (the phone app's list), and sends the code exactly where a typed or
  USB-scanned code goes: the asset opens, the batch check-in or check-out applies, the stocktake counts it, the desk adds
  the device or finds the borrower.
- **One read or continuous.** In the panel's **Open each asset** mode one read opens the asset and the camera goes off.
  Stocktake counting, the loan desk and the panel's check-in and check-out modes keep scanning and show each answer in
  the camera window ("Found AT-0042", "Unknown code: …"); a label held in view counts once, the same label again only
  after 2 seconds (the phone's rule), another label at once.
- **Camera controls where they exist**: a camera switcher when there is more than one camera, and **Turn the light on**
  when the camera has a torch (Chrome on Android, mostly). Escape or **Close** ends it; the camera light goes off when
  the window closes, the page changes, or after a single read.
- **Plain messages** when the camera cannot be used: the page is not on a secure address (a phone browser on
  `http://192.168.x.x` never gets the camera; the message says to use the Asset Tracker app, https, or `http://localhost`
  on the computer itself), camera access blocked (with **Try again**), no camera, the camera in use by another app,
  and a browser that cannot scan.
- **Scan timings** in the camera window (a closed "Scan timings" section): the time from reading a code to its result on
  screen for the last camera scans in the tab (at most 20), their median, the decoder's own time per frame and which
  decoder it was, for the native-vs-web comparison with the phone (M3-QA-04). Kept in memory only, never sent, gone
  on reload.

### Changed

- **The decoder**: the browser's own `BarcodeDetector` where it reads QR, Code128 and DataMatrix (Chrome and Edge on
  Android, macOS, ChromeOS); everywhere else (iOS Safari, Firefox, Chrome on Windows and Linux) the ZXing WebAssembly
  decoder, downloaded only the first time the camera opens on such a browser (about 43 kB of script and a 0.9 MB
  `.wasm`, cached). The `.wasm` is served by the web app itself (`/_next/static/media/`), never from a CDN. A future
  Content-Security-Policy must allow `'wasm-unsafe-eval'` in `script-src` for it (architecture section 9; no CSP is
  set today).
- **Loan desk**: the Device and Return fields wrap their buttons onto a second line on narrow screens to make room for
  **Scan with camera**.

### Not in this release

- Not tried on real devices yet: iPhone Safari (the ZXing path), an Android phone's Chrome (the native path, torch), a
  Windows or Mac webcam with a printed label, read rate in poor light. The founder's
  [0.3.7 checklist](acceptance/m3-checklist.md#037-checklist-web-camera-scanning) covers them; the automated tests use a
  painted canvas as the camera.

---

## 0.3.6 - 2026-12-04 - The app redesigned

The sixth M3 release. Released from branch `release-0.3.6` (cut from `main` at `de131fe`, before the 0.3.7 and 0.4.0
work), the release commit tagged `v0.3.6`; the redesign was built on branch `mobile-redesign` from `main` (`6bc8dcc`,
rebased on `f91a340`). Decision ED-55. Contract:
`GET /v1/assets/summary` (`getAssetSummary`, 226 operations). No migration. The app still runs in **Expo Go** (new
modules are all in Expo Go or JavaScript only). Verification: [AUDIT.md](AUDIT.md) B.49.

### Added

- **Five tabs on the phone**: Home, Assets, a raised gradient **Scan** button, Loaners, Me, with icons and labels. Assets
  shows for `asset:read`, Loaners for `loaner:checkout`; a tab a role cannot use is not there (ED-55).
- **Assets tab**: the assets in your scope, newest change first, a search (name, tag, serial), chips All / Available /
  On loan / Overdue / In repair, more loaded as you scroll, pull to refresh; a tap opens the asset card.
- **Home counts and trend**: the assets in your scope on a highlight card with a 12-week line, and the Available /
  On loan / Overdue / In repair counts. Offline, the last known counts (marked) or dashes.
- **`GET /v1/assets/summary`** (API, `asset:read`): `total`, `available`, `on_loan`, `overdue`, `in_repair` (each equal
  to the total of a `GET /v1/assets` filter inside the caller's scope) and `trend.points` (12 weeks of the total).
  In the web mock too; the web does not use it.
- **Appearance on Me**: Theme System / Light / Dark, and an accent colour (Violet-pink, Teal, Blue, Orange, Green, Rose,
  Purple, Graphite). Applied at once, kept on the phone; status colours never change.
- **Design tokens for the phone** (`tokens.json` namespace `mobile`): the dark palette of the design, a matching light
  scheme and the eight accent presets, with a WCAG AA contrast test over every pair, scheme and preset. The web's
  tokens and look are unchanged.
- **Update required** (M3-QA-03, ED-56; branch `m3-store-minversion`, [AUDIT.md](AUDIT.md) B.52): the app sends its
  version (`X-App-Version`) with every request; when the server needs a newer app it shows a full-screen **Update
  required** with the version the phone has and the one needed, a button to the store page (in Expo Go: how to load the
  newer version) and **Check again**. Actions waiting in the retry queue are kept and sent after the update. A gentle
  **"A newer version is available"** banner on Home (Not now, remembered per version) when the server knows a newer
  release.
- **API: the minimum app version on every app request.** Answers to a request with `X-App-Version` carry
  `X-App-Min-Version` and `X-App-Latest-Version`; an older app gets `426 app-update-required` before anything runs
  (capabilities, health and version stay open). New setting `MOBILE_LATEST_APP_VERSION`; `GET /v1/capabilities` gains
  `latest_app_version`. Requests without the header (the web, scripts) are unaffected. In the web mock too.
- **Me > About**: the app version (with "x.y.z available" or "Update required"), **Privacy policy** and **Help and
  support**, opening the links set in the app's configuration ("Not published yet" until the founder publishes them).
- **Store-readiness assessment** ([engineering/store-readiness.md](engineering/store-readiness.md), M3-QA-02): every
  App Store and Google Play rule that applies, with status, evidence and owner, the draft privacy answers and the
  founder's list.
- **Splash screen and a placeholder app icon** (founder's change request 2026-12-03): the app opens on its mark (an
  asset tag with a QR-style code in the Violet-pink gradient) on the redesign's background, dark or light like the
  phone, and an in-app launch screen with the mark and the product name stays until the fonts, the Appearance choices
  and the stored sign-in have loaded, then fades into the first screen (no fade with Reduce motion). Screen readers hear
  "Asset Tracker, loading" once. App icon, Android adaptive icon and splash image are **placeholders** until the brand
  (F-15); `pnpm --filter @assettracker/mobile generate:brand` renders them again from the final mark.

### Changed

- Expo patch updates: `expo` 58.1.1, `expo-router` 58.0.34, `@expo/metro-runtime` 58.0.18, `expo-file-system`
  58.0.16 (with them Metro 0.88.1); installed once they passed pnpm's one-day minimum release age, with no
  `minimumReleaseAgeExclude` entry. CI's `expo install --check` is up to date again.
- **Eight accent colours on Me > Appearance** (founder's change request 2026-12-03): Rose, Purple and Graphite join
  Violet-pink, Teal, Blue, Orange and Green, shown as a 4 x 2 grid of equal tiles (2 x 4 on a narrow phone or with
  large text). Each passes the same WCAG AA contrast test in both schemes; a colour chosen before is kept.
- **App permissions for the store builds** (M3-QA-02): the camera and photo texts name every place a photo is attached
  (check-out, check-in, repair, new asset); Android removes the media, storage and microphone permissions the app
  never uses (photos are chosen with the system picker); iOS declares no non-exempt encryption. No change in Expo Go.
- **Every phone screen in the new design**: Connect, Sign in and the two-step step, Home, Scan, the asset card, the
  check-out, check-in and transfer sheets and their done state, the repair sheet, the loaner pools and the loan desk,
  the retry queue and its banner, Me, Stocktakes, New stocktake and the counting screen, Quick create, Setup QR. Navy
  surfaces, the violet-to-pink gradient for primary actions, mint accent, status pills, line icons, Inter with
  JetBrains Mono for tags. Wording, behaviour, permissions and accessibility are unchanged.
- **Status colours on the phone**: Checked out is violet (was teal), On loan sky, In repair amber, Overdue and lost
  rose, Ready mint.
- **The loaner pools are the Loaners tab** (no Back link); each pool shows gauges for Available, On loan and Overdue.

### Fixed

Found by the automated run of the 0.3.4 and 0.3.5 checklists (B.50); branch `phone-ui-fixes`, [AUDIT.md](AUDIT.md) B.51.

- **Loan desk: the pool's Available / On loan / Overdue badges now follow loans and returns.** They kept the counts read
  when the desk opened (0.3.4 step 7: **Overdue 2** after an overdue loan came back). They are read again after every
  loan, return and bulk check-in, when a loan or return saved offline is sent, and when the desk is in front again.
- **Offline, a scanned Asset Tracker QR label no longer shows its 32-character code.** The loan desk said "Saved, will
  send: Lend f65fd0…e00ea to …" and the stocktake "Last: 0afc…f907c Saved". It now says "the scanned label" ("Lend the
  device of the scanned label to …", "Last: the scanned label Saved", "Count the scanned label in …" in the queue), or
  the tag when an answer earlier in this session named that label; once sent, the saved line names the tag. Typed tags
  and barcodes that are the tag itself read as before. Signing out forgets the remembered tags.
- **The scanner no longer keeps the old "No asset with that label".** Back from **Create asset** (the new asset's card)
  or its **Cancel**, the answer for the code stayed until **Try again**. Every return to the scanner clears it; the
  label still in view waits the 2 s repeat window as before, and continuous scan is unchanged.

## 0.3.5 - 2026-12-02 - Stocktake

The fifth M3 release (stories M3-STK-01, M3-STK-02, M3-STK-03), together with the picture clean-up merged to `main`
before it (founder report; previously listed as "Unreleased (in 0.3.5)"). Branch `stocktake` from `main` (`c21ef59`), rebased on `main` (`8b746f3`: the tab focus ring and two CI fixes); the
release commit is tagged `v0.3.5`. Five decision entries (ED-48, ED-51, ED-52, ED-53, ED-54). **Migrations 0220**
(`attachment.pending_picture`), **0230** (`stocktake`, `stocktake_item`, the export resource `stocktake_items`, two
new permissions) **and 0231** (resolution `check_in`, Flag for review on the item; folded in after the founder's first
stocktake, branch `stocktake-checkedout`). Contract: tag **Stocktakes** (10 operations), problem code `stocktake-closed`, export resource
`stocktake_items`, optional `purpose` on `POST /v1/attachments`; new setting `FILES_PENDING_PICTURE_MAX_AGE_SECONDS`
(default 24 h). The app still runs in **Expo Go** only (no new module). Verification: [AUDIT.md](AUDIT.md) B.47 (the
picture clean-up) and B.48 (stocktake, with its note on checked-out assets).

### Added

- **Stocktake** (ED-51; [guide 11](guides/11-stocktake.md)): count what is really there and settle the differences.
  - **Start** a stocktake of a **place** (with everything inside it, or that place only), of a **saved filter** of the
    asset list, of a **category**, or of a combination. The assets there at that moment are the **expected** list;
    archived assets, assets marked lost and assets checked out to a person or to another asset are left out (they are
    not on the shelf); an asset checked out to a place is expected. Up to 10,000 assets. The name defaults to the place,
    filter or category and today's date.
  - **Scan**: an expected asset is **Found**; an asset registered somewhere else is **Unexpected** (and says where it is
    registered); a code of no asset you can see is **Unknown** (the same answer for a code that does not exist, one of
    another organisation and one outside your locations). Scanning the same label again, by you or anybody else, says
    "already counted" and changes nothing, so several people can count one stocktake at once. **Found** and **Missing**
    can also be set by hand, and taken back.
  - **Misplaced**: found, but at a place that is neither where the asset is registered nor above it.
  - **Finish**: everything not counted becomes missing; then the missing can be **marked lost**, the unexpected
    **moved** to the place where they were counted (an asset marked lost is marked found there), or either left as they
    are (**Ignore**), as a default and per item. Each change is written to the asset's history and the audit log with
    the stocktake's name. A change that cannot be made (the asset changed meanwhile) is reported and the others still
    apply. **Cancel** ends a stocktake without changing any asset.
- **Stocktake on the phone** (wireframe MOB-06, ED-52): Home's **Stocktake** opens the stocktakes in progress and
  completed, and **+ New** (a place with or without the rooms below it, or a saved filter; an optional name). The
  counting screen shows the progress ("34 of 55 found"), counters, the scanner strip that keeps reading (a vibration
  per answer: success for a new find, a warning for a repeat or an unexpected asset, an error for an unknown code), the
  **Last:** line (tap it to open the asset card) and the list of what is not counted yet with **Found** and **Missing**.
  An unexpected asset opens a sheet: **Move to <place>**, **Ignore**, **Flag for review**, **Open the asset**, **Decide
  later**. **Finish**: the summary, **Mark the N missing as lost**, a note, **Submit**, **Keep open** or **Cancel the
  stocktake**. Home shows **Continue the stocktake**, and a stocktake that was open when the app was killed opens again
  at the next start.
- **Stocktake on the web** (wireframe WEB-18, ED-53): **Stocktakes** in the sidebar with the tabs **In progress**,
  **Completed** and **Cancelled**, progress bars and counts; **New stocktake** (Place with **Include everything inside
  it**, Saved filter, Category, Name, Note). One stocktake: live counts (every 5 seconds while it is open), **Scan or
  type tag to confirm** (a USB scanner works anywhere on the page), the tabs **Expected**, **Not counted**, **Found**,
  **Missing**, **Unexpected**, **Unknown**, **Misplaced**, **Needs attention** and a search; **Found** / **Missing** /
  **Undo** per row; a **When finishing** choice per item and for the selected rows; **Finish stocktake...** with the
  variance, the defaults, your choices and what could not be done; **Cancel stocktake** with a reason; **Export
  variance (CSV)**. A completed stocktake shows what was done to each item.
- **Every stocktake write on the phone goes through the retry queue** with its own retry key, strictly in order for one
  stocktake: a scan made without a connection is sent once later, before the completion.
- **Checked out, found here** (ED-54): an asset that is checked out to somebody and is scanned during a stocktake
  says so, with the holder and the due date (or **Overdue**), and can be **checked in here** when finishing (a real
  check-in at the counted place, in the asset's history and the audit log, with the stocktake's name), ignored (the
  holder is using it in the room) or flagged. On the phone the sheet reads "MOB00019 is checked out to Julie Dahl, but
  it was found here." with **Check in here**, **Ignore**, **Flag for review**, **Open the asset**, **Decide later**; on
  the web the tab **Checked out, found here** (counted under **Needs attention**) shows the holder on each row and
  offers **Check in here** or **Ignore**. Checking in needs the same permission as an ordinary check-in, inside its
  locations; without it (an Auditor) the choice is shown disabled with the reason.
- **Flag for review is kept on the server**: set on the phone or the web, cleared from either, shown on the web as a
  **Flagged** badge and tab; a flagged item needs attention until the stocktake is finished.
- API: `GET/POST /v1/stocktakes`, `GET /v1/stocktakes/{id}`, `/variance`, `/items` (filters `result`, `variance`,
  `misplaced`, `checked_out`, `flagged`, `q`), `POST .../scans`, `.../items/{item_id}/mark`, `.../items/{item_id}/flag`,
  `.../complete` (resolutions `mark_lost`, `move`, `check_in`, `ignore`), `.../cancel`; an item says why an unexpected
  asset is unexpected (`unexpected_reason`: `checked_out` with `checked_out` naming the holder, `elsewhere`,
  `in_place`); the counts add `checked_out`, `flagged` and `needs_attention`; the CSV export resource
  `stocktake_items` (with the holder, due date and flag columns); the problem code `stocktake-closed` (409).

### Changed

- **Roles**: the Asset manager, the Technician and the Auditor may now read and run stocktakes (new permissions
  `stocktake:read` and `stocktake:manage`; the Administrator has every permission). The **Viewer does not**, not even to
  read them (founder decision 2026-12-01). The Auditor's description is now "Read-only including the audit log; runs
  stocktakes". Marking assets lost or moving them when finishing also needs permission to edit assets, so an Auditor
  finishes with **Ignore** only. A role limited to a site runs stocktakes of places inside that site.
- The phone's Home offers **Stocktake** to holders of the new permission (until now: asset editing or audit access, the
  stand-in of 0.3.2).
- **Scans that match no asset** count towards the same limit as the scanner's lookups (60 per 15 minutes per user, then
  "Too many unknown codes" for the rest of the window). For stocktake scans the count is kept inside the scan's own
  database transaction: the old way used a second connection per scan and, with many people scanning at once, ran the
  connection pool dry (found by the test with two auditors scanning one stocktake).
- The phone's retry queue can keep a group of actions strictly in order (used by stocktake); it tells the screen when a
  queued action is answered.
- API: `POST /v1/attachments` takes an optional `purpose: "picture"` (only for a `photo` of an asset or a model), and
  the attachment sweep deletes such uploads that were not set as the picture within
  `FILES_PENDING_PICTURE_MAX_AGE_SECONDS` (86400). Model pictures follow the same rule in the API; the web has no
  model picture field yet.
- Versions: all `package.json` files and `apps/mobile/app.json` are 0.3.5. The server still accepts the 0.3.1 app
  (`MOBILE_MIN_APP_VERSION` stays 0.3.1). **No new app module**: the app still runs in Expo Go.

### Fixed

- **Stocktake: an asset checked out to a person was "Unexpected" in the place it is registered at** (founder report on
  the first stocktake, "Lab 1 and below": 14 such assets, e.g. MOB00019 checked out to Julie Dahl, the phone offering
  "Move to Lab 1"). Assets checked out to a person or another asset are left out of the expected list by design, so
  their scan was plain unexpected with a Move to where they already are. They now read **Checked out, found here**
  (above). **Move is never offered, and never done, for an asset registered at the counted place or below it**, on the
  phone, on the web or by the API (the default "move the unexpected" now moves only assets registered elsewhere).
  Stocktakes already counted read the new way without scanning again: whether an asset is checked out is read from the
  asset when the stocktake is shown, not stored with the scan.
- **A picture picked in the asset form but never saved no longer stays under Attachments** (ED-48). Picking a picture
  in the **Photo** field uploads it at once; until now, leaving the form without **Save** (Cancel, another page, closing
  the tab) or picking another picture first left the upload behind as an ordinary photo of the asset, on the
  Attachments tab and in the storage.
  - Picking another picture (or **Remove**) before Save deletes the picture picked before, at once.
  - **Cancel**, going to another page, or closing or reloading the tab deletes every picture picked in that visit to
    the form that was not saved (the stored file and its thumbnail go too).
  - **Save** keeps only the saved picture. A photo that was already the asset's photo and is replaced or removed by
    Save still stays under Attachments, as before.
  - A new asset whose photo could not be set (rejected by the virus scan, timed out, or the update failed) no longer
    keeps the uploaded file.
  - Safety net: if the browser could not delete a pick (a crash, no network), the server deletes it after 24 hours.
    Only pictures uploaded through the Photo field are marked for this; files added on the Attachments tab, check-out
    and check-in photos, the phone's photos and import files are never touched.
  - Pictures left behind **before** this change are not deleted automatically: delete them on the asset's
    **Attachments** tab (the founder's two copies of `batman-profile.jpg`).
- **Tabs (asset page and every other tabbed page):** the keyboard focus ring is drawn inside the tab. The tab row
  scrolls sideways on narrow screens and clipped a ring drawn outside the tab to two stray vertical lines, seen when a
  tab was clicked right after a keyboard action such as reloading the page (founder report). A tab chosen with the
  mouse or a finger now shows no ring at all; moving between tabs with the keyboard still does.
- **CI:** the secret scan's allow-list names the fake `Idempotency-Key` value of two mobile unit tests (a false positive
  of the generic API-key rule on the 0.3.4 push); the mobile unit tests write failures as GitHub annotations.

### Security

- Stocktake follows the isolation rules of every table (composite keys, row-level security), and the route and
  site-limited replays cover every stocktake route: another organisation's or another site's stocktakes, items and
  assets answer "not found" or "unknown" and are never changed. A scan never reveals whether a code exists in another
  organisation or outside your locations.

### Not in this release

- The web has no audit-log page yet; what a stocktake changed is on each asset's History tab.
- On a real phone still to confirm (the founder's [0.3.5 checklist](acceptance/m3-checklist.md#035-checklist-stocktake)):
  the camera's read rate while scanning continuously, the vibrations, the sheet over the camera with TalkBack and
  VoiceOver, long lists at large text, reopening after Expo Go is killed. Store builds (M3-MOB-02) and the device test
  matrix (M3-QA-01) come next.

---

## 0.3.4 - 2026-12-02 - Loans, repairs and quick-create on the phone

The fourth M3 release (stories M3-FLOW-04, M3-FLOW-05, M3-FLOW-06, and the repair photos of M3-FLOW-02), together with the
web's check-out and check-in photos merged before it. Branch `mobile-loans-repairs` from `main` (`6d2b14d`), rebased on
`main` (`e63bf67`: the custody photos of branch `custody-photos` and the Cloud-first re-plan); the release commit is tagged `v0.3.4`. Two decision
entries (ED-49, ED-50). **No API contract, schema, migration or API code change**: the phone uses the loaner, loan,
repair, asset, category, model, people and attachment endpoints the web already uses, and the web reads the custody
photos with endpoints it already called. The app still runs in **Expo Go** only (no new module). Verification:
[AUDIT.md](AUDIT.md) B.45 (web photos) and B.46 (the phone).

### Added

- **Loaner pool on the phone** (wireframe MOB-07, ED-49; Home's **Loaner pool**, roles that may lend): the pools with
  **Available**, **On loan** and **Overdue**, and per pool:
  - **Quick check-out**: the borrower by scanning their badge (the person's badge number or email; one match is chosen,
    several are listed) or by searching a name (**Recent** people too); the due date from the pool's loan length with
    **Tomorrow**, **In a week**, **Pool default** (never later than the pool allows); then scan the devices one after
    another: each is lent at once and listed with its result. A device **In repair**, **Broken** or **Retired** is
    refused when scanned, naming its status; the server's refusals in the desk's words ("is not in this loaner pool",
    "is already out", "already holds the most devices this pool allows", "is not one of the people this pool lends to").
  - **Lend next available device**: the pool picks the device (idle the longest) and the phone says which to hand over.
  - **Bulk check-in**: scan each device as it comes back, each returned at once ("returned, 3 days late"); also for any
    pool from the pools screen.
  - **Out now**: the pool's loans, overdue first, with **Overdue** and the days late, and **Check in** each.
- **Repair log on the phone** (MOB-08, ED-49): **Log a repair** on the card (and Home's **Repairs**: scan, then the
  sheet): date, what happened, details, quoted cost in the organisation's currency, the status while it is repaired (In
  repair preselected, as on the web), photos. **Close repair** on the card's open repairs: finishing date, what was done,
  the final cost, the status it goes back to, photos (sent with the repair's version). After a **Poor** or **Damaged**
  check-in the done screen offers **Log a repair**.
- **Quick-create from a scan** (MOB-09, ED-50; Asset manager and Administrator only): "No asset with that label" offers
  **Create asset**; the scanned code becomes the **Asset tag**, the **Serial number** or neither (a sensible default
  from its shape); category, model, location, name and one photo, set as the asset's picture once it is checked for
  viruses; then the new asset's card. A scanned Asset Tracker QR label is never used for a new asset (its code belongs
  to the server); the phone says why.
- **The asset card on the phone** shows the asset's open and recent **Repairs** (with **Close repair**) and the photos of
  its **last check-out** and **last check-in**.
- Every new write (loan, return, repair, closing a repair, new asset) goes through the **retry queue** of 0.3.3 with its
  own retry key: without a connection it is saved and sent once when the connection is back.

### Fixed

- **Check-out and check-in photos can be seen on the web.** A photo sent with a check-out, check-in or transfer (from
  the web dialog or from the phone) is uploaded against the asset and then belongs to the custody period (the
  assignment), so the asset's **Attachments** list never showed it and the History only said "1 photo".
  - **History**: under a check-out, check-in or transfer (and a repair event with photos) the photos are small
    thumbnails; one click opens the photo at full size with **Open the original in a new tab** (the dialog of the
    asset's photo). A photo still being checked for viruses says **Being checked**, a rejected one **Rejected**, a
    deleted one **Photo removed**. The same on a person's History tab.
  - **Attachments tab** of an asset: a second section, **Check-out and check-in photos**, lists every such photo, newest
    first, with the file name, the event ("Check-out to A. Chen", "Check-in from A. Chen", "Transfer to B. Diaz"), the
    date and who did it. Read-only: the photos belong to the event, so they are not deleted from here (the API still
    lets a user with `attachment:write` delete one, as before).
  - Who sees them: whoever sees the asset's Attachments tab (`attachment:read`, a Viewer included), inside their
    locations for a site-limited user.
- After a check-out, check-in or transfer in the web the asset's own file list is read again, so a photo that moved to
  the custody period leaves it at once.

### Not in this release

- Extending a loan and a forced check-in to open a repair stay in the web app. Stocktake on the phone comes with 0.3.5.
- A quick-created asset queued without a connection is created without its photo (the photo needs the asset first).

---

## 0.3.3 - 2026-12-01 - Check out, check in and transfer from the phone

The third M3 release (stories M3-FLOW-01, M3-FLOW-02, M3-FLOW-03). Branch `mobile-custody` from `main` (`bcb1aee`); the
release commit is tagged `v0.3.3`. One decision entry (ED-47). **No API contract, schema, migration or API code change**:
the phone uses the custody, undo, attachment, people, location, status and settings endpoints the web already uses. The
web is unchanged. The app still runs in **Expo Go** only: the new modules (`expo-file-system`, `expo-image-picker`,
`expo-image-manipulator`, `expo-network`) are all bundled in Expo Go SDK 58. Verification: [AUDIT.md](AUDIT.md) B.44.

### Added

- **Check out, check in and transfer on the asset card** (wireframes MOB-03, MOB-04, MOB-05): the card's actions are
  buttons now (the ones the server allows this user for this asset; none for a Viewer). Each opens a sheet with the
  web dialog's fields and rules:
  - **Check out** to a **Person** (search by name or email; the last people this phone checked something out to under
    **Recent**), a **Location** or another **Asset**; **Expected return** filled in with the organisation's default
    (Settings > Organisation) and the chips **Tomorrow**, **In a week**, **In a month**, **No date**; **Status after
    check-out** when there is more than one deployed status; **Notes**; **Photos**.
  - **Check in**: from whom, **Condition** (Not recorded, Good, Fair, Poor, Damaged; for Poor and Damaged a note that a
    repair is logged in the web app for now, on the phone from 0.3.4), **Status after check-in** (for example In
    repair), **Location now** (where it is; sent only when changed), **Notes**, **Photos**.
  - **Transfer** in one step to a new holder, with an optional physical destination, return date, reason, notes, photos.
  - The **done** screen: "Checked out", "AT-00123 → A. Chen", the due date, **Undo (10s)** (the web's window, the same
    guarded undo, ED-23), **Scan next** and **Done** (back to the card, read again).
- **Home's Check out, Check in and Transfer** are active: they open the scanner ("Scan the asset to check out"), and the
  scanned asset's card opens that sheet at once.
- **Photos** (design system M7): **Take photo** (the camera full screen) or **Choose from gallery**; the picture is made
  smaller on the phone (at most 1600 px, JPEG; the camera's location data is dropped) and uploaded with its progress
  ("Uploading 45%", "Uploaded, being checked for viruses", "Ready"). Up to three per action. Without a connection the
  photo waits and is sent with the action; a photo that cannot be sent never stops the action (it is left out with a
  note).
- **The retry queue** (wireframe MOB-10): when the server could not be reached (no connection, a dropped connection, no
  answer in 20 s) the sheet says "Could not reach the server. Saved, will retry" and the action is kept on the phone. It
  is sent again by itself when the connection returns, when the app comes back to the front, after a short wait, or on
  **Retry now**, with the same retry key, so the server applies it exactly once even if the first attempt did get
  through. A banner on Home and on the card says "1 action waiting to send" (**Retry now**, **View**), "Sending…",
  "All sent." or "1 action failed: … Already checked out" (**View**). **View** lists the waiting actions with
  **Discard**. The card does not offer a new action for an asset while one of its actions waits.

### Changed

- **Conflicts are explained**: an asset already checked out to someone else ("This asset is already checked out to J.
  Okafor") or changed since the sheet opened ("This asset was changed") is read again and the sheet says what changed;
  if the action is no longer possible it offers **Back to the card**. A refusal (no permission, outside your locations,
  a field to fix) is shown in the sheet and never kept in the queue.
- The camera's permission text also mentions photographing assets; a photo library text is added for later store
  builds (`app.json`).
- `test:live` runs its files one after the other (three of them now sign the demo owner in with two-step codes).
- Versions: all `package.json` files and `apps/mobile/app.json` are 0.3.3. The server still accepts the 0.3.1 app
  (`MOBILE_MIN_APP_VERSION` stays 0.3.1).

### Security

- The queue holds no token or secret (asset ids, the request, the note, photo files) and belongs to one server and one
  sign-in; signing out, a sign-in ended on the web (Security page) and **Use another server** delete it and its photos
  with the tokens. Every action runs under the phone's bearer token, so permissions, location scope and RLS apply as on
  the web.

### Not in this release

- Loaner quick flows and the repair log on the phone, with repair photos (0.3.4); stocktake (0.3.5); bulk check-out by
  scanning several assets; signatures. A device e2e (Maestro or Detox) needs a development build (M3-MOB-02); the
  founder's 0.3.3 phone checklist covers the phone. Nothing runs the queue while the app is closed (Expo Go has no
  background task); full offline-first stays v2.

---

## 0.3.2 - 2026-12-01 - Scan a label with the phone and see the asset

The second M3 release (stories M3-SCAN-01, M3-SCAN-02). Branch `mobile-scan` from `main` (`41b67a1`); the release commit
is tagged `v0.3.2`. Two decision entries (ED-45, ED-46). **No API contract, schema or migration change**: the card is
built from endpoints that already exist; the asset's main photo in the web uses the existing `image_attachment_id`, whose
rule only gets stricter (a clean picture, ED-46). The app still runs in **Expo Go** only (no new native module: `expo-haptics` is bundled
in Expo Go). Verification: [AUDIT.md](AUDIT.md) B.43. Also in this version: the fixes of "CI green, part 2"
([AUDIT.md](AUDIT.md) B.42), released here.

### Added

- **Scan tab** (wireframe MOB-02): the camera full screen with a frame to aim, **Light** (torch), a short vibration when
  a label is read (a different one when nothing matches), the **Last:** line with the latest result, and **Enter tag
  manually** for a label the camera cannot read. Reads the labels' **QR code** (the label URL, whatever server address
  it was printed with), the **Code128** barcode (the asset tag) and **DataMatrix**, plus Code39 and EAN-13. The same
  label held in front of the camera opens the card once, not again and again. **Continuous scan** keeps the camera open
  and shows each asset in the **Last:** line (tap it to open the card). **Scan a label** on Home opens this tab.
- **Camera permission**: the app explains why it wants the camera and asks; if it was refused, it asks again; if it is
  turned off for the app (or restricted on the phone), **Open settings** goes to the phone's settings, and **Enter tag
  manually** always works.
- **Asset card** (wireframe MOB-03): the picture (when the asset has one), tag, name, status, who has it ("With J.
  Okafor", "Checked out to Library") and until when, with **Overdue** when late, then **Location** (the full path,
  "Main building / Block B / Room 204"), **Model** (with the maker), **Category** and **Serial**. **Actions** lists what
  this user may do with this asset now (from the server): **Check out**, **Check in**, **Transfer** ("Coming in
  0.3.3"), **Log a repair** ("Coming in 0.3.4"); none of them is active yet, and a Viewer sees none. Pull down to read
  it again; **‹ Scan** or **Scan next** goes back to the camera, ready for the next label.
- **Not found without a leak**: a code that is unknown, a label of another organisation and an asset outside the user's
  locations all read the same: **No asset with that label**, with **Try again** and **Enter manually**. A serial number
  shared by several assets, too many misses in a row, no connection, and accessory or consumable labels each say what
  happened.
- **Recently changed** on Home: tapping an asset opens its card.
- **The asset's photo in the web** (ED-46; founder request: the phone card showed a picture the web could not set): a
  **Photo** field in the asset form, new and edit. Pick a picture (JPEG, PNG, WebP or GIF); editing, it is uploaded and
  checked for viruses at once and shows **Ready**, and Save makes it the asset's photo; for a new asset it waits with a
  preview and is uploaded right after the asset is created. **Replace photo** and **Remove photo** act on Save; the
  old file stays under **Attachments**, where the current photo is marked **Asset photo** and cannot be deleted while it
  is the photo (the message says to remove it as the photo first). The asset page shows the photo at the top, next to
  the title; clicking it opens the full picture. No photo, no picture and no placeholder. The phone's card shows the same
  photo (with `S3_PUBLIC_ENDPOINT` on the PC's LAN address). The asset list has no thumbnail column (it would cost one
  signed-URL request per row).
- **Scan timings** on the **Me** tab: the time from the camera reading a label to the card (or the answer) on screen for
  the last scans and their median (kept on the phone only, until sign-out; also printed in the Metro terminal), for the
  comparison with web scanning in the beta (M3-QA-04).

### Changed

- The web's scan field and the phone read scanned text with the same code (`packages/schemas`: a label URL on any host
  gives its last path segment; a tag or label code is kept); the web behaves exactly as before.
- The app's signed-in screens are a stack: the tabs and, above them, the asset card.
- **An asset's or model's picture must be a clean file** (ED-46): `image_attachment_id` no longer accepts an attachment
  still being uploaded or scanned (`422` with the code `not-ready`), so a picture can never point at a file the
  scanner rejects and the storage clean-up removes; deleting a picture's file and making it a picture cannot both pass
  at once, and the `attachment.purge` job never removes a file that is still a picture.
- Versions: all `package.json` files and `apps/mobile/app.json` are 0.3.2. The server still accepts the 0.3.1 app
  (`MOBILE_MIN_APP_VERSION` stays 0.3.1).

### Fixed

- **The Viewer's home offered Stocktake** (phone checklist step 18): the entry also needs asset update or audit access
  (founder decision of 2026-12-01: technicians, asset managers, administrators and auditors run a stocktake, never a
  Viewer). Found by the automated run of the 0.3.1 checklist; on `main` since then, released here.
- **An open app did not notice a sign-in ended from the web** until it was started again (step 15): a tab switch and the
  app coming back to the front now ask the server, so the sign-in screen with the notice appears at once, and an access
  token that ran out in the background is refreshed (step 19).
- **CI green, part 2** (AUDIT B.42): the app's first component test no longer times out inside the root build; a
  password-reset link is no longer dropped while the connection pool is busy (background reset transactions wait up to
  30 s for a connection); the critical `cross-spawn` advisory under Expo is fixed with an override to 7.1.2.

### Not in this release

- Check-out, check-in and transfer from the card (0.3.3), photos and repairs (0.3.4), stocktake (0.3.5); a scan mode
  picker (arrives with those flows); a beep on a read (haptics only); creating an asset from an unknown label
  (M3-FLOW-06). The device test matrix with printed labels on several phones is M3-QA-01.

---

## 0.3.1 - 2026-12-01 - The mobile app in Expo Go; the mobile sign-in

The first M3 release (stories M3-MOB-01, M3-MOB-03, M3-MOB-04, M3-MOB-05, M3-AUTH-01). Branch `mobile-foundation` from
`main` (`cbe0b21`, rebased onto `32e801e`); the release commit is tagged `v0.3.1`. One decision entry (ED-44), ADR 0012,
contract changes (5 operations, 5 problem codes), migration 0210, a new app and a new CI job. The founder tests on physical
phones through **Expo Go** only (founder decision of 2026-11-30). Verification: [AUDIT.md](AUDIT.md) B.41.

### Added

- **The mobile app** (`apps/mobile`, Expo SDK 58, React Native 0.88, expo-router), runnable in **Expo Go** on an iPhone
  or an Android phone: [guide 10](guides/10-mobile-app-testing.md) and the [0.3.1 phone checklist](acceptance/m3-checklist.md).
  Light and dark from the web's design tokens; a small component kit (button, text field, card, banner, list item); tabs
  **Home**, **Scan** (a placeholder until 0.3.2) and **Me**.
- **Connect to a server**: type its address (HTTPS; plain `http://` only in Expo Go and development builds, for the LAN
  stack) or scan the **setup QR**. The app checks `GET /v1/health` and the new `GET /v1/capabilities` before it keeps the
  address, and says plainly what is wrong ("Could not reach the server…", "not an Asset Tracker server", "needs a newer
  version of the app").
- **Settings > Organisation > Connect the mobile app** (web): a QR code with the server address the phones use (starts as
  the page's own address, can be changed) and, optionally, the organisation. No password or key is in it.
- **Sign in on the phone**: email and password, the organisation when the email belongs to several, then the 6-digit code
  (sent by itself after the sixth digit, as on the web) or a recovery code. The phone stays signed in (it refreshes by
  itself) until it signs out, is signed out from the web, or 30 days pass without use (90 days at most).
- **A role-aware home**: who is signed in, the organisation and role, the actions the role can use (scan; check-out,
  check-in, loaners, repairs and stocktake are listed with the release that brings them), the five assets changed last.
- **Mobile sign-in API** (ED-44, ADR 0012): `POST /v1/auth/mobile/authorize`, `/authorize/mfa`, `/token`, `/revoke`:
  authorization code with PKCE (S256 only), 15-minute bearer access tokens, refresh tokens that rotate on every use; a
  refresh token or a code used twice signs the phone out. Same throttling, organisation choice and two-step rules as the
  browser. New configuration `MOBILE_ACCESS_TOKEN_MINUTES`, `MOBILE_REFRESH_IDLE_DAYS`, `MOBILE_SESSION_ABSOLUTE_DAYS`,
  `MOBILE_CLIENT_ID`, `MOBILE_REDIRECT_URIS`, `MOBILE_MIN_APP_VERSION`.
- **`GET /v1/capabilities`** (public): the product, API version, server version, the oldest app version served and how the
  mobile sign-in works. `GET /v1/auth/me` returns `tenant.slug`.
- **CI job "Mobile app (Expo)"** in the CI gate: typecheck, lint, unit tests, one React and React Native in the app's
  graph, every dependency bundled in Expo Go, `expo install --check`, the Android and iOS bundle export.

### Changed

- **Signed-in devices** (Security page and an administrator's **Sessions** of a user) list phones of the mobile app by name
  and platform ("Sam's iPhone · Mobile app (iPhone or iPad)") and sign them out like browsers. `SessionInfo` gained
  `client`, `device_name` and `device_platform`.
- Every API route accepts the mobile access token exactly like the session cookie (same tenant, permissions, location
  scope, two-step policy); the self-service routes accept a person (browser or phone), still not an API key. A
  cookie-authenticated change still needs `X-CSRF-Token`; a bearer token does not.
- Versions: all `package.json` files and `apps/mobile/app.json` are 0.3.1 (the mobile app joins the "all equal" rule).

### Security

- Tokens and codes are 256-bit random and stored only as SHA-256; on the phone only in the Keychain / Keystore
  (`expo-secure-store`). Problem codes tell an expired access token (`access-token-expired`) from an ended sign-in
  (`device-signed-out`, `refresh-token-reused`). New security log events `mobile_grant_invalid`, `refresh_token_reused`,
  `access_token_invalid`. The tenant isolation route replay and the location-scope replay now run every route with a
  mobile bearer token too.

### Fixed

- **Signing in on a phone** ended with "Something went wrong. Try again." right after the code was accepted (founder's
  first test on Android, Expo Go): the shared API client handed every response back from its middleware, and
  openapi-fetch refuses one that is not an instance of the global `Response`, which Expo's fetch on React Native does not
  give. The middleware now changes the request in place and returns nothing, so the response is kept as it is; a unit
  test with a Response of another class reproduces the phone's error. Browsers were not affected.

### Not in this release

- Label scanning (0.3.2), custody flows, photos, stocktake (later 0.3.x); MDM pre-set server address and biometric unlock
  (need a development build); EAS builds, TestFlight and Play testing (M3-MOB-02, founder accounts).

---

## 0.2.15 - 2026-11-30 - A polished sign-in and two-step verification

The founder asked for better **Sign in** and **Two-step verification** pages: a plain card left of centre on a flat grey
page, a heading that broke over two lines, links indented like buttons and far apart. Branch `auth-screens` from `main`
(`18a2646`); the release commit is tagged `v0.2.15`. Web only: no contract, migration, API or sign-in logic change.
Verification: [AUDIT.md](AUDIT.md) B.39.

### Changed

- **One frame for every screen before sign-in** (sign in, two-step verification, organisation choice, forgot and reset
  password, invitation, two-step set-up): the product's mark and name centred above the card, the card centred on the
  page (a little higher than the middle), a soft teal glow and a faint dot pattern behind it in light and dark, one card
  width (400 px; 544 px for the QR code and recovery codes), a heading that fits on one line, and the secondary links
  ("Back to sign in", "Use a recovery code") as plain links in a centred row under a divider instead of indented
  buttons. The theme menu stays in the top-right corner.
- **Sign in**: the cursor is in **Email** when the page opens; **Forgot password?** is on the **Password** label row.
  Coming back from the two-step step, the cursor is in the field you need next.
- **Two-step verification**: the card shows the account that is signing in ("Signing in as ...") with **Not you?**,
  which goes back to the email field (it replaces **Back to sign in**). The code field is large, centred and monospaced,
  takes six digits (a pasted "123 456" or "123-456" is cleaned) and **sends the code as soon as the sixth digit is in**,
  once per code; **Verify** is still there. **Use a recovery code** (and back) is under a divider; the recovery-code
  field is a plain text field for codes like `K7QD-4M2X`.
- **Set up two-step verification**: the code field has the same large, centred style; the setup key wraps between its
  groups of four instead of inside one.
- Walk-through: "Changes in 0.2.15".

---

## 0.2.14 - 2026-11-30 - Categories of accessories and consumables; deleted files leave the storage

Two founder reports: accessory and consumable categories could not be created (the stock form even pointed at a
Settings screen that could not do it), and a deleted file stayed in the storage. Branch `stock-categories-files` from
`main` (`799b380`); the release commit is tagged `v0.2.14`. One decision entry (ED-43), an amendment to ADR 0006, one
contract change (`restoreCategory`, the text of the attachment delete), migration 0200 and a new worker job.
Verification: [AUDIT.md](AUDIT.md) B.38.

### Added

- **Settings > Categories shows every kind**: a **Kind** column (Asset, Accessory, Consumable), a **Kind** filter (default
  **All kinds**), the **Kind** chosen when a category is created (default **Asset**; it cannot be changed later, the edit
  form shows it), the tag prefix and the custom fields only for asset categories ("Custom fields and tag prefixes apply
  to asset categories only."). The archive dialog counts what really uses the category ("3 accessories use this
  category. Move or archive them first.").
- **Restore** of an archived category (under **Show archived**; "Category restored."). Refused while a live category of the
  same kind has the name ("A live accessory category already has this name. Rename one of them first.").
- **New category** next to **Category** in the **New accessory** / **New consumable** form (and when editing one), for
  people who manage the catalogue: a small dialog creates a category of that kind and selects it. With no category of
  the kind yet, the hint says how ("No accessory categories yet. Create one with New category, or under Settings >
  Categories.", linked; others are told to ask an administrator).
- **API**: `POST /v1/categories/{id}/restore` (`catalog:manage`, `If-Match`).

### Changed

- **A deleted file leaves the storage**: **Delete** on a file (or `DELETE /v1/attachments/{id}`) keeps its row as
  history and, right after the delete is saved, the worker removes the stored file and its thumbnail (job
  `attachment.purge`: retried while the storage is down, harmless when repeated, never across organisations). Files
  deleted before 0.2.14, rejected or abandoned uploads and the files of old imports (ED-25) are removed by the attachment
  sweep within minutes of the update. Nothing else changes for a deleted file: it was already gone from every list and
  link.
- **Migration 0200**: `attachment.purged_at` (only on a deleted row) and the index the sweep uses.
- Walk-through: new step 21b, a line in step 14, "Changes in 0.2.14"; guide 9 has a paragraph on accessory and
  consumable categories.

### Fixed

- A file uploaded on a record's **Attachments** tab and then deleted no longer comes back as a row still saying
  **Scanning** until the page is reloaded (founder report).
- **Copy tag** (asset list and asset page) and the copy buttons of the setup key and recovery codes work when the app
  is opened on a plain-HTTP address such as the LAN IP (ED-30). The browser's clipboard API exists only on HTTPS or
  localhost, so on such an address the text is copied the older way; before, the list said "Could not copy to the
  clipboard." (founder report).

---

## 0.2.13 - 2026-11-30 - Tidy filters on the asset list

The founder found the filter area at the top of **Assets** messy: a second row of fields of different widths, **Custody**
taller than its neighbours because **Overdue only** hung under its select (the same for **Include sublocations** under
**Location**), and a gap on the right. Branch `assets-filters` from `main` (`77efc69`); the release commit is tagged
`v0.2.13`. Web only: no contract, migration or API change. Verification: [AUDIT.md](AUDIT.md) B.37.

### Changed

- **The filters of the asset list are a grid of equal columns**: every cell has its label on top and its control below,
  so the labels and the controls of a row are on one line. The number of columns follows the width the list really has
  (the sidebar counts): six on a wide screen (Search over two, then Status, State, Category, Model; Location, Department,
  Custody, Held by, Show, Custom field), four at 1280 px, three, two, and one on a phone, with no sideways scrolling.
- **Overdue only** and **Include sublocations** (the latter only while a location is chosen) are in one line under the
  grid instead of under their fields. Same names, same behaviour (**Overdue only** still clears Custody **In stock**).
- The value of the chosen **Custom field** is a cell of its own, labelled with the field's name (for example
  **Screen size (in)**); a long choice in any select ends in an ellipsis instead of widening its column.
- The **View** row (Save view, Clear all filters, Export CSV, Print labels for this filter, Columns, density) and the
  chip **Received together** are unchanged.

---

## 0.2.12 - 2026-11-30 - Model stock and receiving

Stock for serialised items (story M2-REG-04): how many units of each model are on the shelf, handed out, in repair, lost
or archived, a minimum per model with a low-stock alert, and a delivery of N units of one model received in one go by
serial number. Branch `model-stock` from `main` (`689fc46`); the release commit is tagged `v0.2.12`. One decision entry
(ED-42), amendments to ADR 0005 and ADR 0008, one contract change (four operations, `AssetModel.min_in_stock`, the
`receipt_id` filter), migration 0190, a new notification type and a new user guide. Verification: [AUDIT.md](AUDIT.md) B.36.

### Added

- **Stock, tab Models** (`/stock?kind=model`): every model with **Total**, **In stock**, **Assigned**, **Not deployable**,
  **Lost** and **Archived**; each number opens the asset list with that filter (model, state, archived). Search, category
  and manufacturer filters, **Low stock only**. The page is now called **Models, accessories and consumables**, and the
  sidebar's **Stock** also shows for users who can only read assets.
- **The model page** (`/stock/model?id=`): the counts, the minimum with **Edit minimum**, "Low stock: 3 in stock (minimum
  5).", and **Receive units**.
- **A minimum per model**: **Minimum in stock** on Settings > Models and on the model page (empty = none, 0 = tell me when
  none is left). At or below it the model shows **Low stock** and comes first in the dashboard's **Low stock** panel.
- **The notification Low model stock** ("Low stock: Latitude 5440", "Latitude 5440 is at or below its minimum. 3 in stock
  (minimum 5)."): once per crossing, in the bell and in the daily e-mail summary by default, to the people who add assets
  for the whole organisation (a site-limited user is never told: the count covers every site); it re-arms when stock rises
  above the minimum. Eleven notification types now.
- **Receive units** (`/stock/receive`, from the model page, the Models tab and **Receive units** next to **New asset** on
  Assets): serial numbers one per line, typed or scanned (a scanner's Enter starts a new line), at most 500; a serial that
  appears twice or that another asset already has is flagged as you type ("Serial number PF3K2A01 is already used by
  LAP00012."); the purchase date, cost per unit, supplier, order number, location, status, department and notes once for
  all units. Every unit or none: each gets the next tag of its category and its own **Created** history entry, and the
  receipt is one audit entry (`asset_receipt.created`). Then "3 assets created" with **Print labels for these assets**,
  **View assets** and **Receive more**.
- **API**: `GET /v1/model-stock`, `GET /v1/models/{id}/stock`, `POST /v1/asset-receipts` (Idempotency-Key required) and
  `POST /v1/asset-receipts/check`; `AssetModel.min_in_stock`; the asset list and label batch filter `receipt_id`.
- **Guide 9**, [Receive stock](guides/09-receive-stock.md) (draft; its screenshots are shot separately).

### Changed

- **Migration 0190**: `asset_model.min_in_stock`, the tables `asset_model_stock_alert` (the low-stock latch, a row so the
  model's version never moves) and `asset_receipt`, `asset.receipt_id`, and the index `asset_model_stock_idx`, which replaces
  `asset_model_idx` so the counts are one index-only scan (p95 10 to 94 ms on 2 x 50,000 assets; 58 ms in `perf-check.mjs` on the demo perf seed). Triggers queue one
  re-evaluation per model and transaction; the outbox relay counts after the commit under the model's row lock (ED-42).
- **Location scoping**: a site-limited user counts only the units of its site, must receive into a location of its site,
  and sees a serial used at another site as "already used by another asset" (no tag).
- The dashboard's **Low stock** panel and its empty text ("Every model, accessory and consumable is above its minimum.");
  the asset list reads the model, the "not deployable" group and the receipt from the address, with the chip **Received
  together**.
- Walk-through steps 21a (new), 23 (eleven notification types), 45a (new, guide 9) and "Changes in 0.2.12"; guides index.

---

## 0.2.11 - 2026-11-27 - The currency a price column's header names

One import item the 0.2.10 verification saw but did not change (AUDIT B.34, "seen, not changed"): a column titled "Price
(Rs)" did not lend its currency to the plain numbers below it, so on a USD organisation one file gave INR (`Rs.44000/-`) and
USD (`58000`) side by side. Branch `imp-header-currency` from `main` (`c83c157`); the release commit is tagged `v0.2.11`. One
decision entry (ED-41), one contract change (`ImportMappingColumn.currency`, `ImportTemplateColumn.currency`,
`ImportColumnProfile.currency_hint`, and texts), no migration. Verification: [AUDIT.md](AUDIT.md) B.35.

### Added

- **A currency in the price column's title counts for the whole column**: "Price (Rs)", "Cost in INR", "Price ₹", "Cost
  (USD)", "Amount $", "Price EUR", "€", "£", "GBP" and the like, whole words only, with the "Rs" rule of 0.2.10 (the
  organisation's rupee, else INR) and the same rule for "$" (the organisation's dollar, else USD).
- **Match your columns** shows the currency of the Purchase cost column, for example "Currency: INR (from the column name
  "Price (Rs)")", with a list to choose another currency or **Use the organisation's currency**. The choice is stored in the
  mapping and kept by saved mappings.
- **The dry run says once** when the prices are not in the organisation's currency: "Prices in this file are in INR; your
  organisation uses USD. They are stored in INR." (`summary.currencies`, `summary.base_currency`). Nothing is converted.

### Changed

- **Which currency a price gets**, first to last: one written in the cell; a mapped Currency column; a currency set in the
  wizard (beside Purchase cost, a fixed value, or **Currency of costs without one**); the column title; the organisation's.
  Before, a Currency column came before the cell.
- A price written with `$` (`$1,200`, `US$ 1,200`, `A$ 99`) names its dollar; before, it took the import's or the
  organisation's currency. `US$1,200` and `A$ 99` are numbers (they were row errors).
- Guide 1 ("Prices", step 4, step 6), walk-through steps 28 and 38, exit item 8 and "Changes in 0.2.11".

---

## 0.2.10 - 2026-11-27 - Import polish before the founder's real-file trial

The importer before the founder imports real files (M2-IMP-09): M2-IMP-10 and the five import items the automated
walk-through run saw but did not change (AUDIT B.33, "seen, not changed"). Branch `imp-polish` from `main` (`629c47b`);
the release commit is tagged `v0.2.10`. One decision entry (ED-40), an amendment to ADR 0006, one contract change
(`ImportValue.issue.rows` and `.categories`, and texts), no migration. All M2 features are now built and released; the
founder acceptance (M2-UX-01) and the real-file trial are deferred until the founder has the hardware (USB scanner, label
stock, printer) and real files. Verification: [AUDIT.md](AUDIT.md) B.34.

### Added

- **Excel's "Unicode Text (.txt)" and `.tsv` files** (M2-IMP-10): the upload box of an import takes `.csv`, `.txt`, `.tsv`
  and `.xlsx`, and a `.txt` / `.tsv` file is imported under its own name (no renaming to `.csv`). Only import files: every
  other upload keeps `.csv` only. The file is stored as CSV and checked as strictly as a CSV (ADR 0006 amended).
- **Match values says which rows fail**: **Needs a decision** with "3 rows in category Network will be errors" (or "2 rows
  will be errors"), then the reason; `ImportValue.issue.rows` and `.categories` in the API.
- The dry-run summary says why rows are skipped (`skipped_by_code`).

### Changed

- **A re-import where nothing changed** says **Nothing to change: every row matches what is already there.** in a neutral
  (blue) note instead of the amber "No row can be imported. Fix the file and upload it again."; **Nothing to import** stays
  disabled.
- **Uniqueness errors name the field and the record**: "Asset tag CHR-00001 is already used by another asset." in an import
  row (it said only "is already in use") and in the API's 409; likewise "Email ... is already used by <person>.",
  "Employee number ... is already used by <person>.", "Department code ... is already used by the department <name>.".
- Guide 1 lists the Excel save formats that work and the price notations it reads; guides 1 and 2, walk-through steps 25,
  28, 38 and 39 and exit item 8 describe the changes; `01-import-upload.png` re-shot (the upload hint).

### Fixed

- **Prices written "Rs.44000/-"** (also "Rs 44,000/-", "INR 44000", "₹1,14,900.00") were not numbers: a leading `Rs`,
  `Rs.`, `INR` or a currency symbol and a trailing `/-` are now read past, lakh grouping (`1,14,900.00`) still works, and
  the currency is INR ("Rs" takes the import's rupee when that is PKR, LKR, NPR, MUR or SCR).
- **On Match values a long reason ran into the next column**: it wraps inside its column, shows two lines and **Show the
  whole reason** for the rest (the whole text is also the tooltip); axe clean in light and dark.

---

## 0.2.9 - 2026-11-26 - Fixes from the automated run of the founder walk-through

An automated run of the founder's 45-step checklist (`docs/acceptance/m2-walkthrough.md`) on a fresh 0.2.8 stack marked 33
steps OK and 12 Not OK: eight app bugs and seven places where the checklist or a guide was wrong. This release fixes all of
them. Branch `m2-walkfixes` from `main` (`14d5f20`); the release commit is tagged `v0.2.9`. Two founder decisions (a taken
serial errors the row, ED-35; the scan box keeps focus, ED-39), six decision entries (ED-34 to ED-39), two contract changes
(`ImportValue.issue`, the asset filter `import_job_id`), no migration. Verification: [AUDIT.md](AUDIT.md) B.33.

### Added

- **Print labels for the new assets** (ED-38): on **Import finished** the button opens the **Print labels** window for
  exactly the assets the import created ("7 assets match the current filter"). `GET /v1/assets` and the label batch filter
  take the new `import_job_id`.
- **Needs a decision** on **Match values** (ED-37): a name that exists but whose rows would still fail says why (a bare room
  name that several places have, counting the paths the same file creates; a model under another category), counts as
  open, so the step is not skipped, and is left alone by **Create all that are missing**. `ImportValue.issue` in the API.
- **Scan, scan, scan** (ED-39, founder decision): after a scan opens an asset, the cursor stays in the **Scan or type tag**
  box for the next label and a screen reader hears "Opened LAP..."; codes scanned quickly one after the other are all
  read in full, in order.
- A hint under **Recognise existing assets by** for "Tag, else serial number" (ED-35).

### Changed

- **An unknown person in Assigned to is a row error** (ED-34), as Match values, guide 1, guide 2 and ED-18 said; before,
  the row was imported without an assignee. **Leave it empty** imports it unassigned; **Create it** creates the person.
- **"Tag, else serial number": a new tag with a serial another live asset has is a row error** `serial-taken`, "Serial
  number X40100037 is already used by OFF-0001.", in the dry run and at commit (ED-35, founder decision). A serial repeated
  inside the file keeps the duplicate-in-file rule.
- **A "TOTAL ITEMS: 120" line** at the foot of a sheet (one filled cell, a total word and a number) is **Skipped** as "A
  summary line (...), not data; skipped." instead of failing with "The row has no category" (ED-36).
- **Column suggestions prefer whole phrases**: "Bought From" is the vendor (it was suggested as the purchase date), "Date
  of Purchase" the purchase date, "Tag No." the asset tag, "Item" the name; a generic word such as "Name" in "Supplier
  Name" no longer wins over the phrase.
- **Saved views**: after **Clear all filters** the **View** list says **All assets** again, so choosing the view applies it
  (before, re-choosing the selected view did nothing and an export took every asset); a view whose filters were changed
  by hand shows "(changed)".

### Fixed

- **Match values said "Matches Lab 1" / "Matches UniFi U6 Pro" for rows the dry run then rejected** (ED-37): the value
  step and the dry run now use the same resolver rules, and a bare location name gives the same answer whatever the
  order of the rows (before, rows above "Main Building / Lab 1" took the old Lab 1 and rows below it failed).
- **"too_big (name)"** and the other schema codes in **Why rows were rejected** are said in words ("a value is too long or
  too large (name)").
- **Docs** (walk-through steps 6, 12, 17, 20, 24, 27, 28, 39, 40, 41, 43 and exit item 8): **Link to a login** is for
  Administrators, the Kind column and the badge in People; the seeded **Created** entry is "by the system"; the Category
  column of Accessories; the seven created TAB tags; guide 3 names the thermal template in full; guide 4 says **User
  menu**, **Notification settings**; guide 6 and step 43 say the accesses are listed oldest first; exit item 8 runs the
  API suite only, with the mail, MinIO and ClamAV variables (else 5 platform-services tests skip). Guides 1 and 2
  describe the new import rules; `01-import-options.png` is re-shot.

---

## 0.2.8 - 2026-11-26 - M2 close-out before the founder walk-through

The gaps found while preparing the founder acceptance walk-through (M2-UX-01) are closed: web screens for what the API
already did (lost, found and dispose; bulk move), a real Settings landing page, and the guide and doc differences. Also
released: the import test corpus (branch `imp-09-corpus`, M2-IMP-09 first criterion, ED-31) and the walk-through checklist
(branch `m2-acceptance`, `docs/acceptance/m2-walkthrough.md`, 45 steps, updated for this release). Branch `m2-closeout` =
`main` (`d1f826c`) plus no-fast-forward merges of both branches, the fixes and these docs; the release commit is tagged
`v0.2.8`. One contract change (`Person.is_login_placeholder` and the unlink 409, ED-33), no migration. Verification: [AUDIT.md](AUDIT.md) B.32.

### Added

- **Lost, found and dispose on screen** (M2-LIFE-05, ED-32): on the asset page **Mark as lost or stolen** (also while the
  asset is checked out: the window says the check-out ends, and it does), **Mark as found** (a ready status and "Where is
  it now?") and **Dispose** (reason, date, note; the asset is archived and its page says "Disposed of on ...: <reason>").
  A refusal stays in the window; "N accessory units are still checked out to this asset. Check them in on the Stock page
  first." replaces the raw usage counts of that 409 (also when archiving).
- **Bulk dispose**: **Dispose of N assets** in the asset list's bulk bar, one request per asset with a result per asset;
  checked-out assets in the selection are left out with a message.
- **Bulk move**: **Location** in the bulk **Edit** (`POST /v1/assets/bulk-move`), with a note for each asset's history;
  "No location" clears it. A user limited to a site picks only places inside it and cannot clear the location (ED-26).
- **Settings > Organisation** replaces the "Organisation is not built yet" placeholder: the organisation's name, plan and
  currency (shown; no API changes them yet), the check-out defaults (also on the loaner pools page) and the file settings
  (largest upload in MB, never above the plan, and EXIF removal from photos).
- **Import test corpus** (M2-IMP-09): 17 messy files checked in under `apps/api/test/importer/fixtures/corpus`
  (UTF-8 with a BOM, UTF-16 LE "Unicode text", Windows-1252, mixed line endings, semicolons with European decimals and
  dates, quoted delimiters and line breaks, an unclosed quote, title and merged header rows in CSV and XLSX, trailing
  empty columns and rows, header spacing and case, duplicate serials and tags, blank required cells, values over the
  length limits, a cell over the reader cap, XLSX dates, text numbers, formulas, error cells and hidden sheets, formula
  injection), each run through upload, analysis, mapping, dry run and commit in every API e2e run; a generated 100,000-row
  messy file in the nightly perf job (2,000 rows in every e2e run).
- **Founder walk-through checklist** (M2-UX-01): `docs/acceptance/m2-walkthrough.md`, 45 steps with the exit-criteria
  map, the hardware and real-file steps marked; steps 2, 4, 5, 13, 18, 38, 39 and 44 updated for this release.

### Changed

- **A lost or retired status picked by hand** in the asset form or the bulk edit shows a note that it does not close the
  check-out or archive the asset, with **Mark as lost instead** / **Dispose instead** in the form. Saving it is still
  allowed (the API is unchanged, ED-32).
- **Theme**: the System / Light / Dark switch in the sidebar footer (0.2.7, GitHub PR #15) is removed with its test and
  its `theme.systemShort` message; the top bar's **Theme** menu (and the command palette) is the only theme control. The
  design system, the guides index, FEATURES, STATUS and walk-through step 2 say so; the guide screenshot that showed the
  sidebar footer (`06-scoped-assets.png`) is re-shot.
- **Import row errors for a value over its field's length** read "Too long: at most 200 characters." instead of
  "Too big: expected string to have <=200 characters" (same field and code, ED-31).

### Fixed

- **Unlinking a login no longer piles up empty records** (ED-33, founder report): the login's own automatic person record
  (made for a new login, or left by an unlink) cannot be unlinked any more: `DELETE /v1/people/{id}/link-user` answers
  `409 conflict` ("This is the automatic record of the login ...; there is nothing to unlink. ..."), the person page shows
  that sentence instead of **Unlink login**, and the Users menu has no **Unlink person** for it. `Person` has the new
  read-only `is_login_placeholder`; such records carry a **Login's own record** badge on the person page and in the People
  list. After an unlink the message says "<person> keeps their assets and history. The login <email> now has its own
  empty record." with **Open the new record** on the person page. Empty duplicates made before stay; archive them.
- **Open PDF** on a finished label sheet shows the PDF in a new tab (the sheet is fetched into an `application/pdf` blob
  URL) instead of saving it like **Download PDF**.
- **Docs**: guide 1 names the fields `category, model` for row 8 of the error report; guide 2 says an Administrator or an
  Asset manager can run the first Google import (both hold `catalog:manage` and `department:manage`; a site-limited role
  cannot); `docs/getting-started.md` and FEATURES say **Use** and **Save count** for consumables and the user menu >
  **Notification settings** path.

---

## 0.2.7 - 2026-11-25 - M2 wave 3 part 2 completed: access changes, guides, console-style dashboard

Wave 3 part 2 completed (M2-USR-04, M2-SEC-01, M2-OPS-01, M2-DOC-01, ED-27 to ED-30) on top of two pull requests merged on
GitHub after 0.2.6: **#15** (console-style dashboard and teal palette for the System, Light and Dark themes) and **#16**
(CI: dependency audit and mock web e2e run again). Release branch `release-0.2.7` = GitHub `main` (`37ae471`) plus a
no-fast-forward merge of the wave 3 part 2 and LAN branches, follow-ups and these docs; the release commit is tagged
`v0.2.7`.

### Added

- **Console-style dashboard** (GitHub PR #15): five count tiles (All assets, Ready, Assigned, Not deployable, Overdue
  check-outs) with a coloured top edge and their share of all assets, an "Assets by status" chart and a "Utilisation"
  meter, and under **Needs attention** the overdue check-outs as a table (asset, holder, due, status) next to Low stock
  and Open repairs. The overdue card keeps the 0.2.7 wording: a line under its title says what it counts (every
  checked-out asset past its return date, loans included) and its second link is "Overdue loans only".
- **Theme switch in the sidebar footer** (GitHub PR #15): System, Light and Dark, also in the command palette ("Switch
  theme"). The palette is teal in all three themes; the design tokens (`docs/design/tokens.json`, `packages/ui-tokens`)
  and `docs/design/design_system.md` describe it, and the contrast tests cover the new pairs.

- **Isolation harness extension** (M2-SEC-01, ED-28): the route replay now also probes, from the database catalogue,
  every tenant table (the other tenant sees none of the rows, the owner sees all) and every foreign key between tenant
  tables (a reference into another tenant is refused with 23503; a control proves an unenforced key would be reported);
  explicit cross-tenant inserts for assignments, loans, loan alerts, repairs, import rows, pool memberships and
  attachments; object keys tenant-prefixed by a CHECK on every key column, and tampered label PDF, export file and import
  upload URLs refused on the local and S3 drivers; the e2e job queue applies the job payload lint and the real producer
  of every catalogued queue (16) runs through it. All of it runs direct and through PgBouncer.
- **Performance harness extension** (M2-OPS-01): nightly budgets for the 500-label PDF (< 30 s at p95) and for a
  location-scoped user's asset list, search, tag lookup and scan resolve on the 50,000-asset tenant (ED-26 predicate);
  `perf.yml` publishes `apps/api/test-results/*.json` with a job summary (`scripts/ci/perf-summary.mjs`).
- **Add and remove access on Settings > Users** (M2-USR-04, ED-27): in the access dialog ("Change role and access") an
  administrator adds a role assignment (role plus whole organisation or limited to a location) and removes one at a time
  after a confirmation. New API operations `POST /v1/users/{id}/role-assignments` and
  `DELETE /v1/users/{id}/role-assignments/{assignment_id}` (`If-Match`, answer with the updated user and its new ETag).
  The ED-26 rules hold (nobody grants wider than they hold; a location-scoped assignment never gives the org-only
  permissions); each change signs the user out of every device (not you, when you edit yourself) and is audited as
  `user.role_assigned` / `user.role_removed`. Refused with `409` (nothing changes): removing a user's only assignment
  (disable or archive the user instead), removing the last active administrator's administrator assignment, removing your
  own last administrator access, the same role and scope twice, and more than 20 assignments. `PATCH /v1/users/{id}` still
  replaces the whole set. No migration.
- **Pending logins on the Users tab** (ED-27): a login whose invitation is not accepted yet is listed with a "Pending"
  badge and has access, link to a person, resend and revoke there (not devices, two-step reset or deactivate). A pending
  login can be linked to a person.
- **Login picker shows who is who**: "Link to a login" lists the email and the roles under each name (and "pending
  invitation"), so two accounts with the same name can be told apart; search matches the email too.
- **Open the app from another device on your network (development only, ED-30):** `SESSION_COOKIE_SECURE=false` makes
  the API issue the session cookie as `at_session` without `Secure` (instead of `__Host-at_session; Secure`), so sign-in
  sticks over plain HTTP from `http://<LAN-IP>:3001`; before, a browser dropped the `Secure` cookie on any address but
  `localhost`. The default is unchanged (`true`); the API refuses `false` when `NODE_ENV=production` and warns at
  start-up when it is off. `docker-compose.yml` passes `SESSION_COOKIE_SECURE`, `WEB_BASE_URL` (mail links) and
  `S3_PUBLIC_ENDPOINT` from `.env`; the Next dev server reads `DEV_ALLOWED_ORIGINS` (`allowedDevOrigins`; the static
  export is not affected). New "Open the app from another device on your network" sections in
  `docs/getting-started.md` and the developer guide (with the Windows firewall command). No contract change, no migration.
- Docs: user guides (drafts) for administrators in `docs/guides/` (import, Google Admin, labels, loaner day, repairs, location scoping, people and logins, K-12 mapping) with screenshots generated by `docs/guides/tools/shoot.mjs` (M2-DOC-01).

### Changed

- **Palette:** the primary colour moves from blue to teal across the three themes (GitHub PR #15); the guide screenshots
  were re-shot with it (59 pictures).
- **ADMIN_DATABASE_URL** is described the same way in the README, the developer guide, `.env.example` and the contributing
  guide: a full e2e run (CI, the merge check) sets it; without it the isolation catalogue probes and one schema-lint
  fixture skip.
- Schema lint rule 8 requires `tenant_id` to be paired with `tenant_id` in a composite foreign key (migration 0170).
- **Google Admin import:** the org unit path becomes the **department** ("/Students/Grade 5" -> "Students / Grade 5", an
  existing department of that name or of the last part is used, else it is created; every unit is an entry of the value
  mapping), no location is created from it; **Disabled** and **Deprovisioned** devices import as **Retired** instead of
  "In repair". Creating the departments needs `department:manage`.
- **Import dry run:** rows that need a category, model, location, department or person created by the import are now
  checked like every other row (the references are created inside a savepoint that is rolled back), so they no longer
  say "the rest of the checks run when it is committed" each, and the commit finds no new failures there. What still
  waits for the commit (a location below a parent the same import creates) is counted once:
  `summary.validated_at_commit`, shown once on the review step.
- **Loaner desk:** "Lend next available device" lends the device the pool picks and shows its tag; a device whose
  status cannot be lent (In repair, Broken, Retired...) is refused when it is scanned, naming the status.
- **Labels:** the dashboard tile is "Overdue check-outs" (loans included, with a line saying so), the loaner overview
  "Overdue loans"; the hint of the organisation's loan default explains the 7-day fallback of pools.
- **Lists at 1280 px:** People and Stock fit a laptop window (Kind and Category give way below 1440 px, long location
  paths end in an ellipsis with the full path as tooltip); Assets keeps the columns its user chose and scrolls inside
  its table with the tag pinned. `DataTable` columns gained `hideBelow: 'wide'` and `maxWidth`.

- **User guides follow the merged changes** (M2-DOC-01, AUDIT B.28): add and remove access, pending logins and the login
  picker (guides 6, 7), the next available device, the refusal at scan and the overdue labels (guides 4, 5), Google
  Admin departments and Retired devices and the dry-run summary line (guides 1, 2); 59 screenshots re-shot.
- **Mock browser suite uses a quarter of the cores outside CI** (`workers: '25%'`): the default oversubscribed the CPU and
  starved a renderer for ~6 s, the root cause of the intermittent 5 s `expect` timeouts (AUDIT B.28).

### Fixed

- **CI** (GitHub PR #16): `scripts/ci/audit.mjs` passed `pnpm audit --json` as one command string without a shell, so on
  Linux the dependency audit failed with "did not return JSON"; with the audit running again, `effect` (dev only, via
  `@prisma/config`) is overridden to 3.22.4 for GHSA-7589-6fvf-x4pw and the expired `picomatch` allow-list entry is
  removed; the optional mock web e2e job builds the web app's workspace packages first.
- **Isolation e2e without the superuser URL:** the tenant visibility probe of the route replay failed with a SCRAM error
  when `ADMIN_DATABASE_URL` was unset; it now skips like the foreign key probe.
- **Attachment owner checked by the database** (ED-28, migration 0170): an attachment row could name a record of another
  tenant as its owner when written outside the API (the API already refused it). A trigger now refuses it with 23503.
- **Intermittent 500 on a check-in during partition rotation** (the "deadlock flake" of AUDIT B.13 / B.22; ED-28,
  ED-29): creating or dropping an `asset_history` partition locked `asset_history` and then `app.asset` /
  `app.assignment`, the reverse of a custody write, and the deadlock detector sometimes cancelled the custody request.
  Partition DDL is now always the side that yields, in two layers: `app.ensure_partitions` takes every lock it needs
  first and with `NOWAIT` (migration 0180), so it never waits while holding a lock; `ensurePartitions` runs it in its own
  transaction with a 200 ms `lock_timeout` and retries `lock_not_available` (55P03, from either layer) and
  `deadlock_detected` (40P01) with a growing pause.

### Known

Recorded in AUDIT.md section C, not fixed in this release: `ensurePartitions` can use up its 10 NOWAIT attempts under
sustained writes (rerun `migrate` or the monthly job); `assertAnotherAdmin` counts administrators without a row lock, so
two concurrent removals of two different administrators could leave none (older than this release); two e2e flakes (the
TOTP time-step test and the 5 s scan wait in `custody-files.spec.ts`).

### Verification

See [AUDIT.md](AUDIT.md) B.24 to B.29 (the work) and B.30 (release).

## 0.2.6 - 2026-11-25 - M2 wave 3 part 2: location scoping of role assignments

M2 wave 3, part 2: location scoping of role assignments (M2-LOC-03, ED-26). Merge commit message "Merge M2-LOC-03: location scoping of role assignments"; the release commit is tagged `v0.2.6`.

### Added

- **Location scoping for roles** (M2-LOC-03, ED-26): on Settings > Users a role can be given for the whole organisation or
  "Limited to a location" (the location and everything below it), when inviting and with "Change role and access". A
  scoped principal sees and changes only records inside its subtree(s): assets, accessories and consumables by their
  location, people by their home location, loaner pools by their home location, and the repairs, loans, custody records,
  history and attachments that belong to them. Outside the scope a record behaves like one that does not exist (404,
  absent from lists, search, scan resolve and counts, `422 not-found` when named as a target). Records without a location
  are outside every scope, and a scoped user's writes must keep records inside it (`422 required`). Exports, imports and
  label batches of a scoped user are their own, and exports and imports carry the scope to the worker. Notification
  recipients are filtered by scope. The scope is computed per permission, and an org-wide grant of the same permission
  lifts it. A scoped assignment never grants the org-only permissions (users, roles, API keys, audit log, catalogue,
  departments, notification rules).
- `GET /v1/auth/me` returns `location_scope` (null for org-wide users); the web top bar shows "Scoped to: ...".
- Migration 0150: `export_job` / `import_job` `location_scoped` + `location_scope`.
- Tests: the scoped surfaces end to end (`apps/api/test/scoping`), a **scoped route replay** that replays every route as a
  location administrator against another site's records (`apps/api/test/isolation/scope-replay.e2e.test.ts`), web unit,
  mock and axe tests for the scope UI, and a real-stack spec (an administrator scopes a technician to one site).

### Changed

- The forms for assets, people, stock, pools and locations require a location for a scoped user. Settings navigation
  lists only the sections the role can open (Notification rules no longer shows for the Asset manager, who got a 403
  page there).
- Granting a role checks the scope as well as the permissions: nobody grants a permission wider than they hold it.

### Fixed

- Three bugs found and fixed in the implementer's own review of the scoping work: (1) the scope came from the route's
  permission only, so a bundle holding `export:run`, `import:run` or `search:read` org-wide but the data permission at a
  location could export, import or find records outside the scope (scopes are now intersected with the records' own
  permission); (2) a user with an org-wide `user:manage` and a location-scoped role could grant that role org-wide,
  including to themselves (a grant now needs each permission held as widely as granted); (3) a loan return sent the
  device to the pool's home even when that place lay outside the caller's scope (it now stays where it is).
- Test-only: the schema-lint fixture for foreign keys referenced the live `app.asset` table, so it held a SHARE ROW
  EXCLUSIVE lock there until its rollback. Check-ins of parallel test files deadlocked against it and answered 500 (seen
  in a pooled run). The fixture now references a table of its own transaction. This is very likely the "intermittent
  failure" of B.13. `E2E_LOG_LEVEL=error` shows the server side of a 500 in an e2e run.

### Security

Independent security review of the scoping work (AUDIT B.22), all fixed or decided before release:

- **Existence oracles closed:** the saved-view reference check gave no warning for an out-of-scope location or person but
  `not-found` for an unknown id; the import default location accepted an out-of-scope id (200) where an unknown id was
  `422`, and the import value mapping by id resolved out-of-scope locations and people (their names showed in the dry-run
  preview). All three now behave exactly like an unknown id.
- **Prisma spread overwrote the id filter:** a `where` of the form `{ id: x, ...locationScopeWhere(trx, 'id') }` lets the
  spread replace the `id` match, so any in-scope location matched. Those filters are now `AND: [...]`.
- **Scan actions scoped:** scan resolve's `allowed_actions` follows the scope of each action's permission.
- **Accepted boundary (decided by the founder):** an in-scope asset names an out-of-scope holder (id and name in
  `current_assignment`, history, custody list, CSV export), and filtering by that holder id returns those in-scope assets;
  the person record itself stays `404`. ED-26 states it and a test asserts it. ED-26 also documents the ancestor path in
  `/auth/me` and that a location filter on an ancestor of the scope root returns the in-scope descendants.

### Verification

See [AUDIT.md](AUDIT.md) B.22 (implementation and review) and B.23 (release).

## 0.2.5 - 2026-11-24 - M2 wave 3 part 1: imports, loaners, deferred items

M2 wave 3, part 1: the import backend and wizard (M2-IMP-01..08), loaner pools, desk and dashboard (M2-LOAN-01..04, M2-LIFE-09) and three deferred stories (M2-REG-03, M2-USR-03, M2-UX-02).

### Added

- **CSV and XLSX import with a mandatory dry run** (M2-IMP-01..07, ADR 0010, ED-18, ED-19): create an import, upload the file through
  the attachments API (it passes the virus scan first), analyse it (format, encoding UTF-8 / UTF-16 / Windows-1252, delimiter, header
  row, per-column profile, 50 sample rows, suggested mapping), edit the mapping, options and value mapping, dry-run (every row
  validated by the same code as the API, nothing written), commit in batches (one transaction each, resumable after a crash,
  cancellable), download the error report. Entity types: assets, people, locations (paths such as `Site > Building > Room`; missing
  parents are created) and departments. Missing categories, manufacturers, models, vendors, locations, departments and people can be
  created by the import. API: tag Imports, 19 operations (`/v1/imports`, `/v1/import-templates`), problem codes
  `import-wrong-state`, `import-quota-exceeded`, `import-stale-dry-run`; migration 0110 (`import_job`, `import_row`,
  `import_template`); worker queues `import.analyze`, `import.step`, `import.sweep`; configuration `IMPORT_MAX_ROWS` (100,000),
  `IMPORT_BATCH_ROWS` (1,000), `IMPORT_MAX_CONCURRENT` (2).
- **Google Admin ChromeOS preset** and **generic templates** (downloadable CSV / XLSX with a data dictionary): `GET /v1/imports/presets`.
  Creating an import from the Google preset creates the Chromebook category and its custom fields.
- **Saved mapping templates** per organisation, applied to a file by header text.
- The importer reads the `'` an export puts before cells that look like formulas, so exported files import to the original values;
  the error report is formula-safe.
- Notification `import.completed` (bell and e-mail) with the counts.
- Dependencies `yauzl`, `saxes` (XLSX reading) and `fflate` (template workbooks).
- **Loaner pools** (M2-LOAN-01, ED-20, ADR 0011): pools of spare devices with a default and a maximum loan length, a limit of
  loans per person, eligible kinds of people, a home location (returned devices go back there) and an owner; membership of
  assets (one pool per asset, single and bulk add and remove); live counts per pool (members, available, out, overdue, due
  today). Asset list filters `loaner_pool_id` and `in_loaner_pool` (the first used to answer `400`).
- **Quick loans by scanning** (API of M2-LOAN-02): `POST /v1/loaner-pools/{id}/quick-checkout` lends several devices to one
  borrower found by email or badge (`employee_ref`), `POST /v1/loans/return` takes many devices back, both with a result per
  scan; `POST /v1/loaner-pools/{id}/checkout` lends one device (a given one, or the next available). Loan lists
  (`GET /v1/loans`, `GET /v1/loans/{id}`), the overdue list (`GET /v1/loans/overdue`, now implemented) and extending a loan
  (`POST /v1/loans/{id}/extend`, logged in audit and history).
- **Loaner dashboard** (API of M2-LOAN-04): `GET /v1/loaners/dashboard`, per-pool and total counts and the latest activity.
- **Overdue and due-soon alerts** (M2-LOAN-03, ED-21): a daily job per tenant raises each alert once per loan and state
  (a ledger table makes a second run silent); the borrower (when they have a login) and the pool owner or managers are
  notified in-app and by e-mail, with a text that escalates; per-user opt-out through the notification preferences.
- **Custody settings** (M2-LIFE-09): `GET` / `PUT /v1/settings/custody` with the default number of days for the expected return
  (a pre-fill for the dialogs; ordinary check-outs stay open-ended, a loaner pool without its own loan length takes it, ED-24) and the reminder lead time of due-soon alerts.
- Demo data: a Chromebook cart per demo tenant with ten devices, five on loan, two of them overdue (the demo tenants now have
  210 assets).
- Migration `0120` (pools, members, alert ledger, the loan foreign key), queue `loan.alerts`, problem codes
  `loan-limit-reached` and `loaner-pool-inactive`; the 10 loaner operations that were contract-only are implemented, 8 new ones and the 2 custody settings operations are added (203 operations in all with the deferred stories).
- **Sort the asset list by location, assignee and due date** (M2-REG-03, ED-22): the Location, Assigned to and Due back
  columns of the Assets table sort through the server (`?sort=location|assignee|due`, also `-`). An asset with no value (no
  location, in stock, no expected return) is listed last in both directions and paging never skips or repeats a row.
- **Link and unlink a person and a login account** (M2-USR-03, ED-22): `POST` / `DELETE /v1/people/{id}/link-user`
  (Administrators, audited), buttons on the person page and in Settings → Users (new Person column), confirmation dialogs
  that say what happens. `User.person_id` is now filled (`/v1/users`, `/v1/auth/me`). Three new problem codes:
  `person-already-linked`, `login-already-linked`, `login-person-in-use`.
- **Undo toast after a custody action** (M2-UX-02, ED-23): the success toast of a check-out, check-in or transfer (single or
  bulk) offers Undo for 10 seconds. `POST /v1/assets/{id}/undo-custody` performs the inverse action in one transaction
  (never a delete), guarded by `If-Match`, the newest history event and a five-minute window; a new history event
  `custody_undone` (migration `0130`). New problem codes `undo-expired`, `undo-asset-changed`, `undo-not-possible`.
  F8 moves keyboard focus to the notifications (listed in the shortcuts help).
- **Import wizard** (M2-IMP-08): Assets > Import and Settings > Imports. Choose the kind of data (assets, people, locations,
  departments, or a Google Admin ChromeOS export), download a CSV or Excel template with its data dictionary, upload a CSV or
  XLSX file (virus-scanned first), check the column suggestions (profile, confidence, date formats, saved mappings), decide
  the values that match nothing, see the dry run (nothing is saved) with filters and the error report, then import with
  progress and cancel; an import can be resumed from the list after a reload. Built against the real import API and tested
  with a mock that mirrors it exactly, with axe in light and dark.
- **Loaner desk, dashboard and pools** (M2-LOAN-02, M2-LOAN-04): Loaners menu: the desk (scan devices, scan or find the
  borrower, the due date is filled in, Enter lends; bulk return by scanning), the dashboard (cards per pool, overdue loans
  with the borrower, extend a loan, recent activity) and the pool settings with the organisation's loan defaults. The
  check-out and transfer dialogs pre-fill the organisation's default return date (M2-LIFE-09).
- **Loan length and mail rules for loaner pools** (founder decisions of 2026-11-24, ED-24, migration `0140`): the due date
  of a loan is the date typed, else the pool's loan length (now optional), else the organisation's default return days,
  else 7 days, never beyond the pool's maximum (`LoanerPool.effective_default_loan_days` shows the result);
  "next available" lends the device idle the longest (never-lent first, ties by tag); the new pool option
  `email_borrowers_without_login` (automatic: everybody except students; always; never) sends due-soon and overdue mail to
  borrowers who have an address but no login; overdue loans always also go to the owner or the loaner managers. The school
  vocabulary needs no new fields (student ID = employee ref, homeroom = department or room, device number = asset tag):
  see getting-started.md.
- **Import data retention** (ED-25, migration `0141`): the rows, sample cells, value map and uploaded file of a finished
  import are removed after `IMPORT_ROW_RETENTION_DAYS` (default 30) by the scheduled sweep; the job, its counts, summary and
  audit trail stay (`ImportJob.data_purged_at`). The sweep's six-hour give-up on a stuck import is now tested with an
  injected clock.
- The registry, custody, search and import performance suites record their numbers in the ordinary test run and enforce
  the real budgets only when `PERF` is set (the nightly perf job sets it and now runs them).
### Changed

- The contract-only placeholders of the first drafts for imports (`ImportJob` states `dry_run_queued`..., source `snipe_it`) are
  replaced by the built design; the Snipe-IT source returns with M5.
- Uploads of kind `import_file` may be UTF-16 (with a byte order mark) or Windows-1252 CSV; other attachments are unchanged.
- Creating an asset answers with the row it just wrote instead of reading it back (three queries fewer; also faster over the API);
  the tag numbering template is read once per transaction. `people`, `locations` and `departments` create / update take an optional
  audit metadata argument.
- `GET /v1/loans/overdue` lists the asset check-outs past due with the holder, asset tag and name and the pool name
  (new members `asset_tag`, `asset_name`, `holder_name`, `pool_name`).
- The scan lookup of `GET /v1/scan/resolve` is shared with the loaner flows (no behaviour change).
- The history payloads of check-out, check-in and a transfer out of stock now also carry the ids of the statuses
  (`status.from_id` / `to_id`), what an undo restores.


### Fixed

- The Google Admin ChromeOS import committed only 22 of 48 rows: a row undone by its savepoint left the model it had created
  in the reference cache and the following rows hit a foreign key error. The resolvers are now dropped after an undone row.
- The dry run reported "create" for a row whose asset tag another asset already had (matching on serial); it is now an error
  in the dry run.
- Test-only: the isolation tests' schema lint check no longer fails when the schema-lint test's temporary far-future
  partitions exist at that moment in a parallel file.
- Tooling: `docs/engineering/tools/gen.mjs` and `gen-api-md.mjs` run from a plain checkout (`yaml` is a pinned root
  devDependency); the commands are in contributing.md.

### Verification

Independent verification of the merged code: 21/21 turbo tasks, API unit 635, API e2e direct 699/699 and pooled 699/699 on
the rerun (one flake in the first pooled run, fixed in this release), real-stack browser suite 64 passed, contract and
drift checks clean. See [AUDIT.md](AUDIT.md) B.21.

---

## 0.2.4 - 2026-11-24 - managed departments and location edit fixes (M2)

`main` at `000b648` (merge "location edit fixes and managed departments"), version bump in the following commit. Both were
founder requests from the review on 2026-11-24.

### Added

- **Managed departments** (M2-ORG-01, M2-ORG-02, ED-17): Settings → Departments (create, rename, archive, merge by
  reassigning), a department picker on people and assets (also in bulk edit), department column and filter on the People and
  Assets lists, an optional owning department on assets, department name in CSV exports, demo departments (IT, Science,
  Mathematics, Administration, Library, Facilities). API: `/v1/departments` (5 operations), `department_id` on people and
  assets, permissions `department:read` (all roles) and `department:manage` (asset manager; administrators have all).
- Migration `0100`: existing free-text departments become managed departments (one per distinct value per organisation,
  ignoring case and spacing; the most used spelling wins), and people are linked without changing their version.

### Changed

- **Breaking for API clients:** people are written with `department_id`; the free-text `department` field on writes and the
  `?department=` filter are removed (422 if sent). The old column is kept read-only for one release.
- `address.country` on a location must be a two-letter code (stored upper-case).

### Fixed

- **Location edit** (M2-LOC-05, ED-16): an address value over its limit (typically a country name instead of the two-letter
  code) returned a validation error the dialog could not place on a field, so only a generic banner appeared. Errors are now
  shown on the field, limits are checked before saving, a stale save offers "Reload latest", the address is kept when the
  type changes, and address line 2 is no longer dropped. A location's type stays freely editable.

### Verification

Clean build 21/21; API e2e 588/588 through PgBouncer (588/588 direct reported by the change); real-stack browser tests 54/54;
mock browser tests 559/559 (reported). See [AUDIT.md](AUDIT.md) B.16.

---

## 0.2.3 - 2026-11-24 - fixes after the founder review (M2)

`main` at `2d9a14b` (merge "repair/status consistency"). Founder review of the M2 wave 2 build, answered in two batches.

### Added

- **Dashboard with real numbers**: tiles for Ready, Assigned, Not deployable and Overdue, and "Needs attention" panels
  (overdue check-outs, low stock, open repairs). Each tile opens the asset list already filtered (`af19b0a`).
- **No-open-repair hint**: the asset form, the asset page and bulk edit say so when an asset is not deployable but has no
  open repair, with a "Log a repair" shortcut. It never blocks the save (`042dd6b`).
- Demo data: every demo asset labelled "In repair" now has an open repair, so the Repairs page, the dashboard and the status
  labels agree; "Broken" demo assets have none (`f43b108`).
- Contributing rules (`1c0a543`): git rules, contract workflow, migrations, verification checklist and the list of maintained
  docs.
- This documentation set: [API.md](API.md), [FEATURES.md](FEATURES.md), [VERSION.md](VERSION.md), [AUDIT.md](AUDIT.md) and
  the generator [`engineering/tools/gen-api-md.mjs`](engineering/tools/gen-api-md.mjs) (`a5357fd`); version numbers set in
  every `package.json` and release tags added (`e117ca8`).

### Changed

- The "In repair" state is renamed **"Not deployable"** (it covers every status that blocks check-out, for example Broken),
  on the dashboard tile and in the web app (`c05bb9d`).
- The sidebar entry "Accessories and consumables" is shortened to **"Stock"**; truncated or collapsed items get tooltips.
- A repair logged for an asset that is already in an undeployable status takes that status over and returns the asset to
  ready when the repair is closed (`9c02507`).

### Fixed

- Unit and browser tests that failed intermittently on a loaded machine: slow API unit tests (the session-level `SET` scan
  skipped the generated Prisma client, 5 s to 36 ms; PDF decoding tests got a 60 s budget; default unit timeout 15 s)
  (`c583591`), the bulk-edit toast assertion made exact (`a147719`), the real-stack dashboard tile pattern (backslashes were
  lost) (`e5bd3e8`).

---

## 0.2.2 - 2026-11-19 - M2 wave 2: labels, stock, repairs, notifications, views, export

`main` at `2f7c467` (merge "M2 wave 2"). Database migrations `0070` to `0094`; contract tags Accessories, Consumables,
Repairs, Labels, Notifications, Views and Exports; ADRs 0007, 0008 and 0009 (proposed).

### Added

- **Label sheets** (TAG-02, TAG-03): PDF labels with QR and Code128, six fixed templates (the three asked for plus Avery 5163,
  A4 24-up and a 50 x 25 mm page), start position, calibration offsets, asynchronous batches with a download link; 500 labels
  render in about 2 seconds.
- **Accessories and consumables** (ACC-01..04): quantity-tracked stock with check-out and partial returns, an append-only
  stock ledger, derived availability, low-stock alerts, and the Stock screens.
- **Repair log** (MNT-01, MNT-02): open, update, complete and cancel repairs, cost totals per asset, status restore.
- **Notifications** (NOT-01, NOT-02): bell with unread count, list, preferences, administrator rules, daily digest, e-mail.
- **Saved views** shared server-side (REG-01) and **CSV export** of assets, people and locations (REG-02).
- **MFA policy** shown up front on the Security page (AUTH-01).

### Changed

- The web app moved from mocks to the real wave 2 API shapes (`6deb8da`); notification rules screen and repair totals from
  the API (`d46a7be`).

### Fixed

- An asset that still holds accessory units can no longer be archived or disposed of: `409` with the usage counts (`f820c6c`).
- The API end-to-end suite no longer starves the database under load: bounded parallelism, PgBouncer pool 16, Postgres
  `max_connections` 300, partition DDL retries (`d920186`).
- Flaky tests: seed test seeds its own tenants (`d6a308f`), web `findBy`/`waitFor` wait up to 5 s (`46becfa`), toast counts
  (`953544e`), responsive dialog sub-pixel check (`b650623`).
- The real-stack browser test never reuses a leftover static server, which could be proxying to another API (`155c592`).

### Security

- Secret scanner false positives (a label template key, a fake storage key, a fixture idempotency key) are allow-listed
  narrowly rather than weakening the scan (`14ceb94`, `7f53ccb`).

Verified on the merged code: API end-to-end 566 of 566 (direct and through PgBouncer), real-stack browser tests 30 of 30
([STATUS.md](STATUS.md)). One unexplained intermittent API test failure was seen once in five runs under extra load: see
[AUDIT.md](AUDIT.md).

---

## 0.2.1 - 2026-11-19 - M2 wave 1: locations, people, custody, files, scanning

`main` at `916b15c` (merge "M2 wave 1"). Migrations `0040` to `0060`; contract tags Locations, People, Custody, Attachments.

### Added

- **Locations** tree (site, building, room; up to ten levels), moves, `asset_count`, archive guard (LOC-01, LOC-04).
- **People** with or without a login, one person per login account (USR-01, USR-02).
- **Custody**: check-out, check-in with condition and photos, transfer, dispose, mark lost and found, and the chain-of-custody
  history (LIFE-01..07). 50 concurrent check-outs of one asset give exactly one success.
- **Files**: storage adapters (S3 or MinIO, local disk), presigned uploads, ClamAV virus scanning, thumbnails, attachments
  panel (FILE-01..04).
- **Scan codes and scanner**: public codes on assets, `GET /v1/scan/resolve`, the `/s/<code>` link, the keyboard-wedge scan
  panel and manual entry (TAG-01, LIFE-08).

### Changed

- `packages/api-client` never records or replays ETags for `POST` action paths (`29025cb`); the attachment list accepts the
  `asset_model` owner type (`d82a514`).

### Fixed

- Web scan guard so typing shortcuts and pickers are not hijacked by the scanner burst (`b43d383`).

### Security

- Upload hardening (SEC-02): the file type is checked against the declared type, SVG and HTML are refused, signed file
  tokens for local storage, downloads only for clean unchanged files; a throttle on scan-resolve enumeration.

---

## 0.1.0 - 2026-11-18 - M1: tenancy, sign-in, asset registry

`main` at `6634c54` (merge "M1 wave 3"); delivered in four merge steps on 2026-11-17 and 2026-11-18 (wave 1 `d4126e0` and
`fa86857`, wave 2a `a258a69` and `1544b4d`, wave 2b `8b80882`, wave 3 `6634c54`). Accepted by the founder walk-through on
2026-11-19 (`c682619`). Migrations `0001` to `0030`.

### Added

- **Tenancy**: shared database with row-level security on every tenant table, PgBouncer in transaction mode, two database
  roles that cannot bypass RLS, schema lint, two-tenant isolation suite (direct and pooled) with a negative control.
- **Sign-in and access**: email and password (argon2id, breached-password check), browser sessions, TOTP two-step
  verification with recovery codes, invitations, password reset, API keys, five built-in roles, user management (AUTH-01..08).
- **Platform services**: audit log, transactional outbox, background jobs (pg-boss 12), encrypted secrets, e-mail
  (Mailpit in development), logging, metrics and probes.
- **Asset registry**: categories with custom fields, manufacturers, models, status labels, vendors, assets with automatic tags,
  search, exact tag and serial lookup, clone, bulk edit, archive and restore (REG-01..11).
- **Web admin**: sign-in screens, navigation, command palette, registry screens, users and roles.
- **Engineering**: OpenAPI 3.1 contract generated by `gen.mjs`, generated typed client, CI with PostgreSQL 16 and 18 matrix,
  security scanning, image build and Compose smoke test, nightly performance budgets on 2 x 50,000 assets.

### Changed

- Kysely replaced by Prisma 7 over raw SQL migrations; ADR 0001 accepted (`97bb70f`).

### Fixed

- Registry review findings: a regular-expression denial-of-service guard on search, NUL and date inputs that caused `500`,
  filters, edits of archived assets (`4fd487d`).
- Founder walk-through findings: cramped inline role selects and a stray tab-list scrollbar (`d36a5e2`); no way to turn off
  two-step verification or regenerate recovery codes (`3d30054`).

### Security

- `TRUST_PROXY` defaults to `false`: a forged `X-Forwarded-For` is ignored unless the operator names the proxies (`70e7be0`).
- The bundled `npm` was removed from the runtime image, which removed the six Trivy exceptions: the image scan passes with
  none (`7078baf`).
- Tenant policy uses the `NULLIF(current_setting(...), '')` form and the application role has no grants on partitions, both
  findings of the RLS spike ([AUDIT.md](AUDIT.md)).

---

## 0.0.0 - 2026-11-17 - research, validation and Sprint 0

Before any release. Commits `60da59c` (research, product plan, architecture, validation), `1f1b88b` (Sprint 0: monorepo
scaffold, data model, API contract, design, backlog) and `ba8dc0d` (engineering decisions ED-01 to ED-13).

### Added

- Product plan, system architecture, four validation reports and the milestone backlog (M1 to M6).
- The PostgreSQL schema (tested on 16, 17 and 18) and the first OpenAPI contract.
- The Turborepo and pnpm monorepo with `apps/api`, `apps/web` and three shared packages.
