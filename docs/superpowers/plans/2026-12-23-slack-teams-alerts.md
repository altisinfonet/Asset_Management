# Slack and Microsoft Teams alerts (V1.1-3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An administrator on a paid plan adds Slack or Microsoft Teams channels in Settings > Notifications; the
eight team alerts reach each channel, urgent ones at once and slow ones in one morning summary, in the organisation's
language, with no person's name and with a link into the app.

**Architecture:** A channel is an organisation-level recipient inside the notification engine (`apps/api/src/notifications/channels/`,
provided by the global `NotificationsModule`). `NotificationSubscribers.handle` hands each described team alert to a
`ChannelRouter`: urgent types become a `notification_channel_post` at once, slow types a `notification_channel_item`
that the daily `notification_channel.summary` job (08:00 local, the e-mail digest's hour, ED-84) folds into one post per
channel. Posts are sent by a `notification_channel.post` job copied from `webhook.deliver` (claim, POST through
`apps/api/src/outbound` with no transaction open, record; backoff, dead, auto-pause with an outbox event that tells the
administrators). The link is envelope-encrypted with `SECRET_BOX`, like webhook secrets, and only its last 4
characters are ever shown.

**Tech Stack:** TypeScript, NestJS 12 + Fastify, Prisma 7 (schema pulled from SQL migrations), Postgres 18 with FORCE
RLS, pg-boss queues, vitest (unit + e2e), Next.js static export, TanStack Query, MSW mock API, Playwright,
`docs/engineering/tools/gen.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-23-slack-teams-alerts-design.md`

## Global Constraints

- The team alerts, exactly these eight (existing types of `apps/api/src/notifications/types.ts`):
  `loan.overdue`, `consumable.low_stock`, `accessory.low_stock`, `asset_model.low_stock`, `license.expiring`,
  `asset.warranty_expiring`, `attachment.infected`, `webhook_endpoint.paused`. No check-out, check-in or new asset.
- **At once:** `loan.overdue`, `attachment.infected`, `webhook_endpoint.paused`. **Morning summary:** the other five, one
  post per channel, at the hour of the e-mail summary (`dailyAtLocalHour`, 08:00 in the organisation's time zone).
- **No person's name in a channel**, ever: no borrower, no uploader, no file name (a file name can name a student), no
  asset *name* (only the asset tag), no user. An overdue loan reads `CB-014 overdue since <day>` plus a link.
- The link: stored encrypted (`SECRET_BOX`, context `notification-channel-link:<tenantId>:<channelId>`), never returned by
  any endpoint, never in the audit log, a log line, an error text, a job payload or the mock; shown as `…` + its last 4
  characters (`link_hint`).
- Slack: JSON `text` plus simple `section` blocks (mrkdwn), links as `<url|text>`; no buttons. Teams (Workflows "post to
  a channel when a webhook request is received"): one Adaptive Card 1.4 in `attachments[0]` with
  `contentType: application/vnd.microsoft.card.adaptive`; links as markdown in `TextBlock`s; no actions. The retired
  Office 365 connector links (`*.webhook.office.com`, `outlook.office.com/webhook`) are refused with a sentence that
  says to use Workflows.
- Texts in the organisation's language and regional format (`regionalOf(null, tenant, available)`), seven languages
  (en, hi, es, fr, de, ar, bn), Latin digits in Bengali (`intlLocale`, ED-106).
- Paid plans only: new plan feature `chat_alerts` (Free `false`, Starter/Pro/Enterprise `true`). Every post goes through
  `apps/api/src/outbound` (`OutboundPolicy`, `outboundRequest`), 10 s total (`WEBHOOK_TIMEOUT_MS`), no redirects.
- Permission `notification:manage` (already org-only in `ORG_ONLY_PERMISSIONS`). At most 20 channels per organisation.
- Migration **1060** (range 1060-1079), expand-only. Numbering: **ED-108**, **AUDIT B.151**, **LEARN lesson 26**; docs say
  "Unreleased (in 0.8.13)".
- No new npm package. No secrets in the repo. Git identity `user4 <milan@altisinfonet.in>`; **no Co-Authored-By or any
  Claude/Anthropic line** in commits. Never touch the founder's Docker stack (project `assettracker`, ports
  3000/3001/5433/6432/1025/8025/9000/9001/3005/3006/8081); e2e on your own compose `-p`, own ports outside
  58440-58639 and 50050-50249, `down -v` at the end.

## Review Focus

1. A stock item or licence named `<!channel> *urgent* <https://evil.example|click> & co` must appear literally: no
   @channel ping in Slack, no forged link or bold in either app. Pinned by the escaping tests of Task 2.
2. A link pasted with a trailing space or newline, the retired Office 365 connector link, or a Slack link in the Teams
   field must get a clear `422` on `/url` before anything is saved. Pinned by the `checkLink` tests of Task 3 and the
   API test of Task 5.
3. Slack answering `429` with `Retry-After` during a burst (40 overdue loans in one `loan.alerts` run) must not pause the
   channel or lose posts: retried after the wait, `consecutive_failures` unchanged. Pinned in Task 3.
4. An organisation that moves to Free with channels configured: nothing is posted, no items pile up for later, the
   screen says why, and the channels can still be paused, listed and deleted. Pinned in Tasks 4, 5 and 6.
5. A failure text that quotes the link (the outbound client's message, a receiver's body) must be stored and shown
   with the link replaced by the hint. Pinned by the "never the link" e2e of Task 3.

---

### Task 1: Data layer, plan feature, catalogue

**Files:**
- Create: `apps/api/migrations/1060_notification_channels.sql`
- Modify: `apps/api/prisma/schema.prisma` (regenerated by `db:pull`, never by hand)
- Create: `apps/api/src/notifications/channels/catalogue.ts`, `apps/api/src/notifications/channels/catalogue.test.ts`
- Modify: `apps/api/src/control-plane/plans.ts` (`FEATURE_KEYS`, each plan's `features` and `includes`),
  `apps/api/src/control-plane/plan-enforcement.ts` (`FEATURE_TEXT.chat_alerts = 'Slack and Microsoft Teams alerts'`),
  `apps/api/src/control-plane/entitlements.test.ts`, `apps/api/test/billing/plans.e2e.test.ts`
- Modify: `apps/api/src/data-export/catalogue.ts` (`NOT_EXPORTED` gets the three tables with a reason)
- Modify: `apps/api/src/config/env.ts`, `.env.example` (two settings)
- Test: `apps/api/test/notifications/channels-data.e2e.test.ts`

**Interfaces — Produces:**
- Tables (all via `app.create_tenant_table`, so FORCE RLS, the tenant policy and the grants of every organisation table):
  - `app.notification_channel` (grants `select, insert, update, delete`): `name text` 1-100, `app text` in
    (`slack`,`teams`), `link_secret bytea` 1-16384 bytes, `link_key_id text` 1-64, `link_hint text` 1-8,
    `types text[]` cardinality 1-8 without nulls, `status` `active|paused` default `active`, `paused_reason`
    `manual|failures`, `paused_at`, `consecutive_failures int >= 0 default 0`, `failing_since`, `last_post_at`,
    `last_post_status` `succeeded|failed`, `last_error text <= 500`, `last_success_at`; constraint
    `(status = 'paused') = (paused_reason is not null)`; index `(tenant_id) where status = 'active'`.
  - `app.notification_channel_item` (grants `select, insert, update, delete`): `channel_id uuid` with foreign key
    `(tenant_id, channel_id)` -> `notification_channel (tenant_id, id) on delete cascade`, `type text`, `vars jsonb`
    (object, `pg_column_size <= 4096`), `link text <= 500`, `dedupe_key text` 1-200, `summarised_at`; unique
    `(tenant_id, channel_id, dedupe_key)`; index `(tenant_id, channel_id, created_at) where summarised_at is null`.
  - `app.notification_channel_post` (grants `select, insert, update, delete`): `channel_id` as above, `kind` in
    (`alert`,`summary`), `type text null`, `dedupe_key text null <= 200`, `body text` (`octet_length <= 65536`), `status`
    in (`pending`,`retrying`,`succeeded`,`dead`,`cancelled`), `attempt_count 0-20`, `next_attempt_at`, `last_attempt_at`,
    `response_status 100-599`, `error text <= 500`; unique index `(tenant_id, channel_id, dedupe_key) where dedupe_key is not null`;
    due index `(tenant_id, next_attempt_at) where status in ('pending','retrying')`.
- `catalogue.ts`:
  `export const CHANNEL_APPS = ['slack', 'teams'] as const; export type ChannelApp`;
  `export const CHANNEL_ALERT_TYPES` (the eight, in the Global Constraints order) `as const satisfies readonly NotificationType[]`; `export type ChannelAlertType`;
  `export const IMMEDIATE_CHANNEL_TYPES: ReadonlySet<ChannelAlertType>` (the three);
  `export function isChannelAlertType(t: string): t is ChannelAlertType`;
  `export function channelLinkContext(tenantId: string, channelId: string): string` -> `notification-channel-link:<t>:<c>`;
  `export function linkHint(url: string): string` -> `'…' + url.slice(-4)`;
  `export const MAX_CHANNELS = 20; export const CHANNEL_SUMMARY_MAX_LINES = 20; export const CHANNEL_RETENTION_DAYS = 30;`
- Plan feature `chat_alerts`: `PLANS.free.features.chat_alerts === false`, `true` on starter, pro, enterprise; each paid
  plan's `includes` gains `'Slack and Microsoft Teams alerts'`.
- Config: `CHANNEL_MAX_ATTEMPTS` (int 1-20, default 6), `CHANNEL_PAUSE_AFTER_FAILURES` (int 1-1000, default 10).

- [ ] **Step 1: Failing tests.** `catalogue.test.ts`: `CHANNEL_ALERT_TYPES` equals the eight in order; every entry
  passes `isNotificationType`; `[...IMMEDIATE_CHANNEL_TYPES].sort()` equals `['attachment.infected','loan.overdue','webhook_endpoint.paused']`;
  `isChannelAlertType('asset.checked_out') === false`; `linkHint('https://hooks.slack.com/services/T0/B0/abcdWXYZ') === '…WXYZ'`.
  `entitlements.test.ts`: `PLANS.free.features.chat_alerts === false`, `PLANS.starter.features.chat_alerts === true`;
  the existing `toEqual({ location_scoping: false, saml: false })` becomes `{ location_scoping: false, saml: false, chat_alerts: false }`;
  `planFeatureProblem('chat_alerts', e).detail` contains `'Slack and Microsoft Teams alerts is not included in the Free plan. It is available on Starter and higher.'`.
  `channels-data.e2e.test.ts` (raw SQL as in `test/isolation/m5-isolation.e2e.test.ts`): tenant B's channel row,
  inserted as the owner, is invisible to tenant A's `app_user` transaction (0 rows from all three tables); an insert
  with `app = 'discord'` fails with SQLSTATE `23514`; deleting a channel deletes its items and posts (cascade);
  `app.schema_lint()` returns no violation.
- [ ] **Step 2:** `pnpm --filter @assettracker/api test -- catalogue entitlements` -> FAIL (module and key missing).
- [ ] **Step 3:** Write the migration with the header comment style of `0420_webhooks.sql` (what each table holds, why
  the link is encrypted, "Expand-only (ED-64) ... Migration range 1060-1079 belongs to this change"); `catalogue.ts`;
  the plan feature; the two config keys (zod in `env.ts`, documented lines in `.env.example` next to `WEBHOOK_*`);
  the three `NOT_EXPORTED` reasons (the channel: "an ENCRYPTED link, never exported; add it again in the new system").
- [ ] **Step 4:** Migrate your own database, then `pnpm --filter @assettracker/api db:pull`; `git diff` of
  `schema.prisma` shows only the three models. `pnpm --filter @assettracker/api test` and
  `pnpm --filter @assettracker/api test:e2e -- channels-data plans schema-lint data-export` green;
  `pnpm --filter @assettracker/api schema:lint` prints nothing.
- [ ] **Step 5:** Commit `feat(notifications): channel tables (migration 1060), the chat_alerts plan feature (ED-108)`.

### Task 2: Message model and texts in seven languages

**Files:**
- Modify: `apps/api/src/notifications/templates.ts` (the `en` catalogue and three render functions),
  `apps/api/src/notifications/locales/{hi,es,fr,de,ar,bn}.json`
- Create: `apps/api/src/notifications/channels/message.ts`, `apps/api/src/notifications/channels/message.test.ts`

**Interfaces — Consumes:** `ChannelAlertType`, `ChannelApp`, `CHANNEL_SUMMARY_MAX_LINES` (Task 1); `Recipient`, `Vars`,
`formatDay`, `plural` and the `DATE_VARS` handling already in `templates.ts`.

**Interfaces — Produces:**
- Catalogue keys (English copy fixed here; `{product}` is not used, the name is literal like `push.body`):
  `channel.loan.overdue` `'{asset} overdue since {due_date}'`; `channel.attachment.infected` `'A file was blocked by the virus scan and removed'`;
  `channel.webhook_endpoint.paused` `'The webhook to {host} was paused after repeated failures'`;
  `channel.consumable.low_stock`, `channel.accessory.low_stock`, `channel.asset_model.low_stock` `'{name}: {quantity} left (minimum {minimum})'`;
  `channel.license.expiring` `'Licence {name} ends on {date}'`; `channel.asset.warranty_expiring` `'Warranty of {asset} ends on {date}'`;
  `channel.summary.title_one|_other` `'Axemtra morning summary: {count} alert|alerts'`;
  `channel.summary.more_one|_other` `'...and {count} more in Axemtra'`; `channel.test` `'Axemtra is connected to this channel'`;
  `channel.open` `'Open in Axemtra'`. The heading of an at-once post is the existing `push.<type>` text.
- `templates.ts`: `export function renderChannelLine(type: ChannelAlertType, recipient: Recipient, vars: Vars): string`
  (numbers and `date`/`due_date` formatted as `renderNotification` does; a missing var renders empty, never a fallback
  that names someone); `export function renderChannelPhrase(recipient: Recipient, key: 'channel.test' | 'channel.open' | 'channel.summary.title' | 'channel.summary.more', count?: number): string`.
- `message.ts`:
  `export interface ChannelLine { text: string; url?: string }`;
  `export interface ChannelMessage { heading: string; lines: ChannelLine[]; more?: string; open?: ChannelLine }`;
  `export function alertMessage(type: ChannelAlertType, regional: Recipient, vars: Vars, url: string | undefined): ChannelMessage`;
  `export function summaryMessage(regional: Recipient, items: ReadonlyArray<{ type: ChannelAlertType; vars: Vars; url?: string }>): ChannelMessage` (at most `CHANNEL_SUMMARY_MAX_LINES` lines, then `more`; items in the order given);
  `export function testMessage(regional: Recipient, appUrl: string): ChannelMessage`;
  `export function escapeSlack(text: string): string` (`&`->`&amp;`, `<`->`&lt;`, `>`->`&gt;`);
  `export function escapeTeams(text: string): string` (backslash before each of ``\ * _ [ ] ( ) ~ ` # > -`` and `<` -> `&lt;`);
  `export function bodyFor(app: ChannelApp, m: ChannelMessage): string` (the JSON sent: Slack `{ text, blocks }`, Teams `{ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: { $schema, type: 'AdaptiveCard', version: '1.4', body: TextBlock[] } }] }`).

- [ ] **Step 1: Failing tests** in `message.test.ts`:
  `renderChannelLine('loan.overdue', {language:'en',locale:'en-IN'}, { asset: 'CB-014', due_date: '2026-12-02' })` matches `/^CB-014 overdue since .*2.*Dec.*2026$/`;
  for each of the eight types and each of the seven languages the line is non-empty and has no `{` left;
  every `bn` line, title and `more` (count 1234) has no character in `[০-৯]` and contains `1,234` for the `more`;
  `escapeSlack('<!channel> & <https://evil.example|click>') === '&lt;!channel&gt; &amp; &lt;https://evil.example|click&gt;'`;
  `JSON.parse(bodyFor('slack', alertMessage('consumable.low_stock', 'en', { name: '<!channel> *urgent*', quantity: 2, minimum: 5 }, 'https://app.example/stock/view?kind=consumable&id=1'))).text` contains `&lt;!channel&gt;` and not `<!channel>`;
  the Slack body has `blocks[0].type === 'section'`, `blocks[0].text.type === 'mrkdwn'`, no block of type `actions`, and the line as `<https://app.example/...|…>`;
  `JSON.parse(bodyFor('teams', m)).attachments[0].contentType === 'application/vnd.microsoft.card.adaptive'`, `content.version === '1.4'`, no `actions` key, and a name `[x](https://evil.example)` appears as `\[x\]\(https://evil.example\)`;
  `summaryMessage('en', 25 items).lines.length === 20` and `.more === '...and 5 more in Axemtra'`;
  `testMessage('en', 'https://app.example/').heading === 'Axemtra is connected to this channel'`;
  a guard test: for every key `channel.*` of `en`, no `{borrower}`, `{filename}`, `{name_of_person}` or `{user}` placeholder appears.
- [ ] **Step 2:** `pnpm --filter @assettracker/api test -- message` -> FAIL.
- [ ] **Step 3:** Add the keys and the two render functions to `templates.ts`; write `message.ts`; translate the keys into
  the six JSON catalogues (same placeholders and plural forms as the other keys of each file: Arabic six forms, Bengali
  `_one`/`_other`; machine draft, the product name untranslated).
- [ ] **Step 4:** `pnpm --filter @assettracker/api test -- message notifications` green; `node scripts/ci/i18n-check.mjs`
  and `node scripts/ci/rtl-check.mjs` pass.
- [ ] **Step 5:** Commit `feat(notifications): the Slack and Teams message from one model, seven languages (ED-108)`.

### Task 3: Sending, retries and the pause

**Files:**
- Create: `apps/api/src/outbound/check-url.ts` (moved out of `WebhookDispatcher.checkUrl`), its test in `apps/api/src/outbound/outbound.test.ts`
- Modify: `apps/api/src/webhooks/delivery.ts` (`checkUrl` calls the shared helper; behaviour unchanged)
- Create: `apps/api/src/notifications/channels/dispatcher.ts`, `apps/api/src/notifications/channels/dispatcher.test.ts`
- Modify: `apps/api/src/jobs/catalogue.ts`, `apps/api/src/jobs/scheduler.ts`, `apps/api/src/jobs/jobs.test.ts` (if it pins the lists)
- Modify: `apps/api/src/notifications/types.ts`, `templates.ts`, `locales/*.json`, `subscriptions.ts` (the paused notice)
- Modify: `apps/api/src/notifications/notifications.module.ts` (provide and register)
- Test: `apps/api/test/notifications/channel-support.ts` (fake servers, a seeding helper), `apps/api/test/notifications/channels-delivery.e2e.test.ts`

**Interfaces — Consumes:** Tasks 1 and 2; `OutboundPolicy`, `outboundRequest`, `parseOutboundUrl`, `OutboundError`;
`retryDelaySeconds` from `webhooks/signing.ts`; `SECRET_BOX`, `AUDIT_WRITER`, `OUTBOX_PUBLISHER`, `JOB_QUEUE`, `APP_CONFIG`.

**Interfaces — Produces:**
- `export async function checkOutboundUrl(policy: OutboundPolicy, text: string, resolve?: Resolver): Promise<{ ok: true; url: URL } | { ok: false; code: 'invalid' | 'https-required' | 'dns' | 'blocked-address'; message: string }>`.
- Queues: `notification_channel.post` (copy of `webhook.deliver`: tenantScoped, ownTransactions, interactive, retryLimit 2,
  expire 1 min), `notification_channel.sweep` (copy of `webhook.sweep`), `notification_channel.summary` (copy of
  `notification.digest`). Producers: `channel-sweep` every 300 s, `channel-summary` every 3600 s, both per tenant.
  Payloads ids only: `{ tenantId, postId }`, `{ tenantId }`.
- `export class ChannelDispatcher` (constructed like `WebhookDispatcher`, deps `{ jobs, audit, outbox, secretBox, config, resolve? }`):
  - `checkLink(app: ChannelApp, text: string): Promise<{ ok: true; url: string } | { ok: false; code: string; message: string }>` —
    trims, `checkOutboundUrl`, then the app's shape unless the host is allow-listed (`policy.hostAllowed`): Slack host
    `hooks.slack.com` or `hooks.slack-gov.com` and path `/services/...`; Teams host ending `.logic.azure.com` or
    `.powerplatform.com`; a `*.webhook.office.com` or `outlook.office.com` host gets code `retired-connector`; a Slack
    link given for Teams (or the reverse) gets code `wrong-app`.
  - `send(app: ChannelApp, url: string, body: string): Promise<{ ok: boolean; status: number | null; retryAfterSeconds: number | null; error: string | null }>` —
    one POST, `Content-Type: application/json`, `User-Agent: Axemtra-Channels/1`, `WEBHOOK_TIMEOUT_MS`, body kept 2 KB;
    2xx is success (Slack 200 `ok`, Teams 202); `error` is a plain sentence with the link replaced by `linkHint`.
  - `createPost(tx: Tx, tenantId: string, p: { channelId: string; kind: 'alert' | 'summary'; type: ChannelAlertType | null; dedupeKey: string | null; body: string }): Promise<string | null>` — `on conflict do nothing` on the dedupe index; queues the first attempt in the same transaction (singleton `${postId}:1`); returns null for a duplicate.
  - `post(payload: { tenantId: string; postId?: unknown }, ctx: Pick<TenantStepsJobContext, 'withTx' | 'tenantId'>): Promise<string>` — claim / send / record exactly as `WebhookDispatcher.deliver`.
    Rules: `429` (and `503` with `Retry-After`) retries after `min(max(Retry-After, 1), 300)` s and does NOT count toward
    `consecutive_failures`; `400`, `403`, `404`, `410` are not retried (the post is `dead` at once); others retry with
    `retryDelaySeconds(n, WEBHOOK_RETRY_BASE_SECONDS)` up to `CHANNEL_MAX_ATTEMPTS`. Health as `recordHealth`: success
    resets; a failure increments; pause when `consecutive_failures >= CHANNEL_PAUSE_AFTER_FAILURES` or a post died and
    nothing succeeded since it was made. On pause: delete the channel's unsummarised items, audit
    `notification_channel.paused` (`meta: { automatic: true, consecutive_failures }`), publish outbox
    `notification_channel.paused` `{ channelId, failures }`.
  - `sweep(payload: { tenantId: string }, ctx: Pick<TenantJobContext, 'tx'>): Promise<number>` — re-queues lost attempts
    (as `WebhookDispatcher.sweep`), cancels waiting posts of paused channels, deletes posts in a final state and
    summarised items older than `CHANNEL_RETENTION_DAYS`.
- New notification type `notification_channel.paused` in `types.ts` (label `'Slack or Teams channel paused'`,
  recipients `'Users who manage notifications (Administrators).'`, `roleConfigurable: false`,
  defaults `{ inApp: true, email: 'immediate', push: true }`); texts `notification.notification_channel.paused.title`
  `'Channel paused: {name}'`, `.body_one|_other` (plural by `failures`, says to fix the link in Settings > Notifications
  and resume), `push.notification_channel.paused` `'A Slack or Teams channel was paused'`, in all seven languages; a
  subscription `holdersOf('notification:manage')`, vars `{ name, failures }`, link `/settings/notifications`, `null` when
  the channel is no longer paused.
- Test helper `seedChannel(app: App, t: TenantFixture, c: { app: ChannelApp; url: string; types?: ChannelAlertType[]; name?: string }): Promise<string>` (encrypts with the app's `SECRET_BOX`); fake servers `startFakeSlack()` / `startFakeTeams()` returning `{ base: string; received: Array<{ path: string; body: unknown }>; close(): Promise<void> }`; path `/services/T0/B0/ok` answers `200 ok`, `/gone` `404 no_service`, `/busy` `429` with `Retry-After: 1` once then `200`, `/fail` `500`; Teams `/workflows/ok` answers `202`.

- [ ] **Step 1: Failing unit tests** (`dispatcher.test.ts`, resolver stubbed): `checkLink('slack', ' https://hooks.slack.com/services/T0/B0/x \n')` is ok and trimmed;
  `checkLink('teams', 'https://contoso.webhook.office.com/webhookb2/x')` -> code `retired-connector`;
  `checkLink('teams', 'https://hooks.slack.com/services/T0/B0/x')` -> `wrong-app`; `checkLink('slack', 'http://hooks.slack.com/services/x')` -> `https-required`;
  `checkLink('slack', 'https://hooks.slack.com/other')` -> `invalid`; a host resolving to `169.254.169.254` -> `blocked-address`.
  The webhook tests that cover `checkUrl` stay green unchanged.
- [ ] **Step 2: Failing e2e** (`channels-delivery.e2e.test.ts`, `startRegistryApp({ OUTBOUND_PRIVATE_ALLOWLIST: '127.0.0.1:<slack>,127.0.0.1:<teams>', WEBHOOK_RETRY_BASE_SECONDS: '0', CHANNEL_MAX_ATTEMPTS: '3', CHANNEL_PAUSE_AFTER_FAILURES: '4', WEBHOOK_TIMEOUT_MS: '1000' })`, jobs played as `webhooks.e2e.test.ts` plays them):
  a post to `/ok` -> status `succeeded`, the fake got the exact `body`, channel `last_post_status = 'succeeded'`;
  Teams `/workflows/ok` answering 202 -> `succeeded`;
  `/busy` -> retried after the wait, `succeeded`, `consecutive_failures === 0`, channel still `active`;
  `/fail` -> 3 attempts then `dead`; with nothing delivered since, the channel is `paused` with `paused_reason = 'failures'`, one audit row `notification_channel.paused`, the holders of `notification:manage` get a `notification_channel.paused` notification and the channel's waiting items are gone;
  `/gone` -> `dead` after 1 attempt;
  **never the link**: the token segment of every seeded link appears in no column of the three tables except `link_secret` (checked on `encode(link_secret,'escape')` not containing it either), in no `audit_log` row, in no job payload of `pgboss.job`, and in no captured pino line; a `/fail` receiver whose body echoes the request URL leaves `last_error` with the hint only;
  a post of a paused channel is `cancelled` by the claim; tenant B's post id run in tenant A's job is `nothing`.
- [ ] **Step 3:** Run both -> FAIL. Implement `check-url.ts`, `dispatcher.ts`, the queues and producers, the new type, its
  texts and subscription; register in `NotificationsModule.onModuleInit` (`registerTenantSteps('notification_channel.post', ...)`, `registerTenant('notification_channel.sweep', ...)`).
- [ ] **Step 4:** `pnpm --filter @assettracker/api test` and `test:e2e -- channels-delivery webhooks notifications jobs` green;
  `node scripts/ci/i18n-check.mjs` passes.
- [ ] **Step 5:** Commit `feat(notifications): post to Slack and Teams with retries and the pause after failures (ED-108)`.

### Task 4: Routing the eight alerts and the morning summary

**Files:**
- Create: `apps/api/src/notifications/channels/router.ts`
- Modify: `apps/api/src/notifications/subscriptions.ts` (`Described.channel`, the eight entries, `Subscription.channelDedupe`),
  `apps/api/src/notifications/subscribers.ts` (`handle`), `apps/api/src/notifications/notifications.module.ts` (summary job)
- Test: `apps/api/src/notifications/notifications.test.ts` (describe output), `apps/api/test/notifications/channels-routing.e2e.test.ts`

**Interfaces — Consumes:** Tasks 1-3; `ENTITLEMENT_SOURCE` (`entitlementsFor(tenantId, tx)`, as `plan-limits/limits-check.ts`
injects it); `availableLanguages`, `regionalOf`; `NotificationService.absolute`; `dailyAtLocalHour`.

**Interfaces — Produces:**
- `Described.channel?: Record<string, string | number>` — the ONLY values a channel may show. Set by exactly the eight entries:
  `loan.overdue` `{ asset: asset.asset_tag, due_date }`; `attachment.infected` `{}`; `webhook_endpoint.paused` `{ host }`;
  the three low-stock entries `{ name, quantity, minimum }`; `license.expiring` `{ name, date }`;
  `asset.warranty_expiring` `{ asset: asset.asset_tag, date }`.
- `Subscription.channelDedupe?: (event: OutboxDelivery) => string` — `loan.overdue` uses `loan.overdue:<assignmentId>`
  (one channel post per loan, not one a day; ED-108); the others default to the subscription's `dedupe`, else the event id.
- `export class ChannelRouter { route(tx: Tx, alert: { type: ChannelAlertType; vars: Record<string, string | number>; link?: string; dedupeKey: string }): Promise<{ posts: number; items: number }>; summary(payload: { tenantId: string }, ctx: TenantJobContext): Promise<number> }`
  - `route`: returns `{0,0}` when the organisation's entitlements lack `chat_alerts`; else for every `active` channel whose
    `types` contain the type: immediate types -> `createPost(kind 'alert')` with `alertMessage` rendered now in the
    organisation's language and `absolute(link)`; slow types -> insert an item (`on conflict do nothing`).
  - `summary` (registered with `dailyAtLocalHour('notification_channel.summary', ...)`): without `chat_alerts`, marks every
    waiting item summarised and posts nothing; else per active channel with waiting items, one `createPost(kind 'summary', dedupeKey 'summary:<local day>')`
    from `summaryMessage` (oldest first), then marks those items `summarised_at = now()`.
- `NotificationSubscribers.handle`: after the rule check and `describe`, when `isChannelAlertType(sub.type)` and
  `described.channel` is set, calls `router.route(...)` regardless of whether any user is a recipient; the early return
  before `describe` only happens when there are no candidates, no e-mail recipients AND the type is not a team alert.

- [ ] **Step 1: Failing tests.** Unit (`notifications.test.ts`): for an overdue loan whose borrower is `Asha Roy` and whose
  asset is `CB-014 Chromebook`, the `describe` output's `channel` equals `{ asset: 'CB-014', due_date: '2026-12-02' }`;
  for every team alert the `channel` object has no key in `['borrower','filename','signature','name_of_person','user']`.
  E2E (`channels-routing.e2e.test.ts`, fake Slack of Task 3, real outbox relay):
  an overdue loan -> exactly one post to the channel at once whose body contains `CB-014` and not `Asha` nor `Chromebook`;
  the same `loan.overdue` event redelivered, and the next day's alert for the same loan -> still one post;
  `attachment.infected` and `webhook_endpoint.paused` post at once; the body never contains the file name `asha-roy-id.pdf`;
  a `consumable.low_stock` and a `license.expiring` -> no post, two items; running the summary handler at 08:00 local
  (`clock` of `dailyAtLocalHour`) -> one post whose body contains both lines, items summarised; a second run that day posts nothing;
  a channel whose `types` lack `loan.overdue` gets nothing for it while a second channel gets it;
  a paused channel gets neither posts nor items;
  the rule for `loan.overdue` disabled (`notification_rule.enabled = false`) -> no post;
  the organisation on Free (`chat_alerts` false) -> no post, no item, and the summary marks old items without posting;
  a type with no user recipient at all (no pool manager, borrower without login) still reaches the channel.
- [ ] **Step 2:** Run -> FAIL.
- [ ] **Step 3:** Implement `router.ts`, the `channel` values and `channelDedupe` in the eight entries, the change to
  `handle`, the summary registration.
- [ ] **Step 4:** `pnpm --filter @assettracker/api test` and `test:e2e -- channels-routing notifications loaners licenses notification-scope time-zones` green.
- [ ] **Step 5:** Commit `feat(notifications): team alerts to channels, at once or in the morning summary (ED-108)`.

### Task 5: API endpoints and the contract

**Files:**
- Create: `apps/api/src/notifications/channels/channels.service.ts`, `channels.controller.ts`, `schemas.ts`
- Modify: `apps/api/src/notifications/notifications.module.ts` (controller, service), `apps/api/test/conformance/exemptions.ts` (`outbox` reason for `createNotificationChannel`)
- Modify: `docs/engineering/tools/gen.mjs` (a `// [V1.1-CHANNELS] BEGIN ... END` block placed BEFORE `[M5-API-DOCS]`;
  `FEATURES` and `S_.PlanFeatures` gain `chat_alerts`), then regenerate `docs/engineering/openapi.yaml`,
  `packages/api-client/src/generated/schema.ts`, `docs/API.md`, `docs/developers/errors.md`, `docs/developers/axemtra.postman_collection.json`
- Test: `apps/api/test/notifications/channels-api.e2e.test.ts`

**Interfaces — Consumes:** Tasks 1-4; `RegistryBase`, `stalePrecondition`, `assertIfMatch`, `setEtag`, `RequiredIfMatch`,
`NoIdempotencyKey`, `PlanEnforcement.assertFeature`; the patterns of `WebhooksService` / `WebhooksController` and
`ConnectionsService.testInline` / `testSaved`.

**Interfaces — Produces (all `@RequirePermission('notification:manage')`, tag `Notifications`):**

| Operation | Route | Notes |
|---|---|---|
| `listNotificationChannels` | `GET /v1/notification-channels` | `{ data: NotificationChannel[] }`, oldest first, no paging (max 20) |
| `createNotificationChannel` | `POST /v1/notification-channels` | body `{ name, app, url, types? }` (types default: all eight); `201`, ETag, Location; `chat_alerts`; `409` at 20 |
| `getNotificationChannel` | `GET /v1/notification-channels/{id}` | ETag |
| `updateNotificationChannel` | `PATCH /v1/notification-channels/{id}` | If-Match; `{ name?, url?, types? }`; a new `url` re-encrypts and resets the health; `chat_alerts` |
| `deleteNotificationChannel` | `DELETE /v1/notification-channels/{id}` | If-Match; `204`; any plan |
| `pauseNotificationChannel` / `resumeNotificationChannel` | `POST .../{id}/pause`, `.../{id}/resume` | `200`; resume needs `chat_alerts` and resets failures |
| `testNotificationChannel` | `POST .../{id}/test` | `200 NotificationChannelTestResult`; no transaction open while posting; a failed test does not count toward the pause; `chat_alerts` |
| `testNotificationChannelLink` | `POST /v1/notification-channels/test` | `@NoIdempotencyKey`; body `{ app, url }`, nothing stored; `chat_alerts` |

- Schemas: `NotificationChannel` (`id, name, app, link_hint, types, status, paused_reason, paused_at, consecutive_failures,
  failing_since, last_post_at, last_post_status, last_error, last_success_at, created_by, created_at, updated_at`; never a
  `url`), `NotificationChannelList`, `NotificationChannelCreate` / `NotificationChannelUpdate` (`additionalProperties: false`;
  `url` described as write-only: "never returned; shown as `link_hint`"), `NotificationChannelTest` `{ app, url }`,
  `NotificationChannelTestResult` `{ ok: boolean, status: integer|null, message: string }`, enum `ChannelAlertType` (the eight).
  `422` field problems on `/url` with the codes of `checkLink`; `403 plan-feature` with `feature: chat_alerts`.
- Audit actions (`auditView` = `name, app, link_hint, types, status`; never the link): `notification_channel.created`,
  `.updated` (`meta.link_changed: true` when the url changed), `.deleted`, `.paused`, `.resumed`, `.tested` (`meta.ok`).
  No outbox event for configuration (conformance exemption, as `createWebhookEndpoint`).

- [ ] **Step 1: Failing e2e** (`channels-api.e2e.test.ts`, fake Slack/Teams of Task 3): create -> `201`, `link_hint === '…' + url.slice(-4)`,
  `JSON.stringify(body)` does not contain the link's token, nor does any later list/get/patch/pause/resume answer, nor
  the audit rows; `types` defaults to the eight; `PATCH` with only `name` keeps the link (a test still reaches `/ok`);
  `POST /v1/notification-channels/test` with `/ok` -> `{ ok: true, status: 200 }` and the fake received
  `Axemtra is connected to this channel`; with `/gone` -> `{ ok: false, status: 404 }` and `consecutive_failures` unchanged;
  the Office 365 link -> `422` at `/url` code `retired-connector`; `types: ['asset.checked_out']` -> `422` at `/types/0`;
  the 21st channel -> `409`; a Free organisation: create, update, resume and both tests -> `403` `plan-feature` with
  `feature: 'chat_alerts'`, while list, get, pause and delete work; a user without `notification:manage` and a
  location-scoped Administrator -> `403`; tenant B's channel id -> `404`; `contractViolations()` is `[]`.
- [ ] **Step 2:** Run -> FAIL.
- [ ] **Step 3:** Implement schemas, service, controller; the `gen.mjs` block (descriptions in plain words, the help for
  each app: Slack's incoming webhook, Teams' Workflows link); regenerate:
  `node docs/engineering/tools/gen.mjs docs/engineering/openapi.yaml`, `pnpm --filter @axemtra/api-client generate`,
  `node docs/engineering/tools/gen-api-md.mjs`, `node docs/engineering/tools/gen-dev-docs.mjs`.
- [ ] **Step 4:** `npx -y @redocly/cli@2.79.0 lint docs/engineering/openapi.yaml`; `gen-api-md.mjs --check` and
  `gen-dev-docs.mjs --check` pass; `pnpm --filter @assettracker/api test:e2e -- channels-api conformance` green.
- [ ] **Step 5:** Commit `feat(api): Slack and Teams channels in Settings > Notifications, the test post (ED-108)`.

### Task 6: The web screen and the mock API

**Files:**
- Create: `apps/web/src/lib/notifications/channels-api.ts`, `apps/web/src/components/notifications/channels-section.tsx`,
  `apps/web/src/components/notifications/channel-dialog.tsx`, `apps/web/src/components/notifications/channels-section.test.tsx`,
  `apps/web/src/mocks/channel-handlers.ts`, `apps/web/src/mocks/channel-handlers.test.ts`, `apps/web/e2e/notification-channels.spec.ts`
- Modify: `apps/web/src/app/(app)/settings/notification-rules-screen.tsx` (renders `<ChannelsSection />` below the rules),
  `apps/web/src/mocks/handlers.ts` (`...channelHandlers`), `apps/web/src/mocks/plan-handlers.ts` (`chat_alerts: key !== 'free'`),
  `apps/web/src/app/(app)/settings/plan-screen.tsx` (offer line `plan.offer.chatAlerts`),
  `apps/web/src/i18n/messages/notifications.ts`, `apps/web/src/i18n/messages/plan.ts`, `apps/web/src/i18n/locales/{hi,es,fr,de,ar,bn}.json`,
  `apps/web/src/lib/ui-actions.ts` (regenerated)

**Interfaces — Consumes:** the generated client types `components['schemas']['NotificationChannel' | 'NotificationChannelCreate' | 'NotificationChannelUpdate' | 'NotificationChannelTestResult']` (Task 5); `usePlan()`.

**Interfaces — Produces:**
- `channels-api.ts`: `channelKeys.list()`; `channelsApi.{ list(), create(body), update(id, version, body), remove(id, version), pause(id), resume(id), test(id), testLink(body) }`
  (`testLink` through `withoutIdempotencyKey`); `CHANNEL_ALERT_TYPES` (the eight, same order as the API).
- The section, under the heading **Channels**: on Free (`usePlan().data?.features.chat_alerts === false`) a banner
  "Slack and Microsoft Teams alerts are on the Starter plan and higher" with a link to `/settings/plan`, no Add button,
  existing channels still listed with Pause and Delete; else a list (name, app, `link_hint`, status badge, last post)
  and **Add a channel**. The dialog: name, app (radio Slack / Microsoft Teams), the link (`type="password"`,
  `autoComplete="off"`; on edit empty = keep), the eight alerts as ticked checkboxes grouped "At once" / "Morning
  summary", a `<details>` with the steps for the chosen app (Slack: create an app > Incoming Webhooks > Add New Webhook
  to Workspace > copy; Teams: in the channel > Workflows > "Post to a channel when a webhook request is received" >
  copy the link), and **Send a test** which calls `testLink` (`test` when editing without a new link) and shows
  "It arrived" or the API's message. Pause / Resume / Delete (confirm) per channel.
- Mock: channels per organisation in `localStorage` key `at-mock-channels`, seeded with one active Slack channel
  "IT team" and one paused Teams channel "Library" (`paused_reason: 'failures'`); a link whose host contains `down`
  fails the test with `{ ok: false, status: 404 }`; Free -> `403 plan-feature` on the same operations as the API; the
  link is never stored in the mock (only `link_hint`).

- [ ] **Step 1: Failing tests.** `channel-handlers.test.ts`: create returns `link_hint` and no `url`; the stored
  `localStorage` value never contains the posted link; Free -> `403` `plan-feature` on create.
  `channels-section.test.tsx` (MSW server): lists "IT team" with `…` + 4 characters; Add with an Office 365 link shows the
  API's `retired-connector` sentence under the link field; Send a test shows "It arrived"; on Free the banner shows and
  there is no "Add a channel"; unticking `loan.overdue` sends `types` without it.
  `notification-channels.spec.ts` (mock API, like `webhooks.spec.ts`): an administrator adds a Slack channel, sends a
  test, pauses and deletes it; axe finds no violation on the section (as `a11y-webhooks.spec.ts`); in Arabic the
  section is right-to-left.
- [ ] **Step 2:** `pnpm --filter @assettracker/web test -- channel` -> FAIL.
- [ ] **Step 3:** Implement; English keys in `messages/notifications.ts` (`notifications.channels.*`) and `plan.offer.chatAlerts`,
  then the six locale files (Latin digits in `bn.json`).
- [ ] **Step 4:** `pnpm --filter @assettracker/web typecheck lint test` green; `node scripts/ci/ui-api-parity.mjs --write`
  then `node scripts/ci/ui-api-parity.mjs` passes; `node scripts/ci/i18n-check.mjs`, `node scripts/ci/rtl-check.mjs` pass;
  `pnpm --filter @assettracker/web exec playwright test notification-channels` green.
- [ ] **Step 5:** Commit `feat(web): Channels in Settings > Notifications, with a test post (ED-108)`.

### Task 7: Docs

**Files:** `docs/VERSION.md` ("Unreleased (in 0.8.13)"), `docs/STATUS.md`, `docs/FEATURES.md`, `docs/AUDIT.md` (B.151),
`docs/engineering/decisions.md` (ED-108), `docs/API.md` (prose around the generated table), `docs/developers/changelog.md`,
`docs/guides/changelog.md` ("Unreleased, in 0.8.13"), new guide `docs/guides/30-slack-and-teams-alerts.md` and its row
in `docs/guides/README.md`, a pointer from `docs/guides/29-phone-notifications.md`, `docs/LEARN.md` (lesson 26),
`docs/legal/data-inventory.md`, `docs/legal/subprocessors.md`, `docs/V2-PLAN.md` / `docs/PRODUCT-V1-V2-V3.md` (V1.1-3 built).

- [ ] **Step 1:** ED-108 records the decisions this plan made where the design was silent: the feature key `chat_alerts`
  (Starter and higher); one channel post per overdue loan (`channelDedupe`); no file name and no asset name in a
  channel; `429` not counted toward the pause; permanent `4xx` not retried; the pause rule copied from ED-74
  (`CHANNEL_PAUSE_AFTER_FAILURES` = 10, or a dead post with nothing delivered since); 20 channels; posts and items kept
  30 days; a disabled notification rule silences channels too; the test post is synchronous.
- [ ] **Step 2:** The guide: what a channel gets and when, the Slack steps, the Teams Workflows steps (and why the old
  connectors are refused), what a message shows and never shows (no names), the pause and how to resume, Free vs paid.
  Data inventory: the encrypted link and the three tables (no personal data by design; 30 days). Sub-processors: Slack
  and Microsoft receive what the customer's own channel receives at the customer's request; they are the customer's
  services, not our sub-processors (say so in one paragraph). LEARN lesson 26: "Incoming webhooks: a URL that is a
  password" (why the link is a secret, why we encrypt it, why only the last 4 characters show).
- [ ] **Step 3:** Changelogs, VERSION, STATUS, FEATURES, AUDIT B.151 (the security points: SSRF guard, the link never
  returned or logged, escaping against `<!channel>`, RLS on the three tables).
- [ ] **Step 4:** `node docs/engineering/tools/gen-api-md.mjs --check` passes; every link in the new guide resolves.
- [ ] **Step 5:** Commit `docs: Slack and Microsoft Teams alerts in the guides, changelogs, ED-108, B.151, lesson 26`.

---

## Self-review

- **Spec coverage:** Settings > Notifications > Channels, administrators, paid plans and the Free sentence (Tasks 1, 5, 6);
  name, app, link, Send a test with its sentence and the result (Tasks 2, 5, 6); help for Slack and Teams Workflows (6, 7);
  several channels, untick per channel, pause, delete (5, 6); the eight alerts, no everyday activity (1, 4); at once vs
  one morning summary at the e-mail summary's hour (4); short line, tag or licence name, link, no person's name (2, 4);
  pause after repeated failures with e-mail and bell to administrators (3); engine reuse, outbound SSRF, retries, link
  encrypted and never shown in full or logged (3, 5); Slack text + blocks, Teams Adaptive Card, one model, seven
  languages, Latin digits (2); migration with RLS, contract, web screen, fake servers, guides and changelogs (1, 3, 5, 6, 7).
- **Types:** `ChannelAlertType`, `ChannelApp`, `ChannelMessage`, `ChannelDispatcher.createPost`, `ChannelRouter.route` and
  the queue names are defined once (Tasks 1-4) and used with the same names later.
- **Review Focus:** each of the five lines has its test in Tasks 2, 3, 4, 5 or 6 as noted.
