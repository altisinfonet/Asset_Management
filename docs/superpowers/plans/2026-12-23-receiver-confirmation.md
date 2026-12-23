# Receiver's confirmation (V1.1-6) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an asset is checked out (or lent, or transferred) to a person and confirmation is asked, the receiver
confirms "I received it" or reports "This isn't right", from an e-mailed one-time link without a login or on the staff
member's screen (web and phone); the answer is stored on the hand-over, shown on the asset page and in History, findable
in the asset list, and a report alerts the person who checked it out and the administrators.

**Architecture:** The answer lives on the hand-over (`app.assignment`, new `acceptance_*` columns next to the existing
`acceptance_state`). A new `lifecycle/receipt/` unit owns the state machine (`ReceiptService`: detail, on-the-spot
answer, mark as sorted, send the link), the link (`identity.receipt_token`, hash only, resolved before the tenant is
known, like `identity.invitation_token`; written with `afterTenantCommit`, ED-61) and its mail (`ReceiptMailer`, template
`custody.receipt-request`). `CustodyService.checkout` / `transfer` (and loans through `checkout(..., loan)`) call
`ReceiptService.onHandOver` when the new assignment is `pending`. The organisation setting is a new member
`receiver_confirmation` of `tenant.settings.custody`; screens apply it and send the flag, the API never applies it to a
plain check-out. A confirmation never touches the asset row (its version and the undo toast stay valid).

**Tech Stack:** TypeScript, NestJS 12 + Fastify, Prisma 7 (schema pulled from SQL migrations), Postgres 18 with FORCE
RLS and the `app_identity` sign-in role, pg-boss, vitest (unit + e2e), Next.js static export, TanStack Query, MSW mock
API, Playwright + axe, Expo / React Native with jest, `docs/engineering/tools/gen.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-23-receiver-confirmation-design.md`

## Global Constraints

- Asked only for check-outs **to a person** of **one asset** (also loans from a pool and transfers to a person). Not
  accessories, not check-outs to a location or another asset: `acceptance_required: true` with such a target is ignored
  (stored `not_required`), never a new `422` (it was accepted before).
- Setting **Ask the receiver to confirm** in `GET/PUT /v1/settings/custody`: **Off** (default) / **For these
  categories** / **Always**; changing it needs `catalog:manage`. Screens apply it and send `acceptance_required`
  explicitly; a check-out without the flag (CSV import, API clients, older phone apps) is **not asked**.
- States: not asked -> waiting (`pending`) -> confirmed (`accepted`); waiting -> reported (`declined`) -> confirmed (a
  later answer) or sorted. Sorted is final. A report changes nothing else: the asset stays checked out.
- The link: one random token (`generateToken`, 256 bits), only its SHA-256 stored; works **once**, for **14 days**,
  dies when the hand-over ends (check-in, transfer, undo), is answered on the spot, is sorted, or a newer link is sent.
  Opening it (GET) never answers anything; only the button (POST) does. Tokens are deleted **30 days after expiry**.
- The mail and the page show only the asset (tag, name, model), the organisation and who handed it over and when;
  never the receiver's name or address, never another hand-over. "What's wrong?" holds at most **500** characters; the
  typed name 1-200 characters and must not be empty.
- On the spot stores the typed name, the staff account whose session it was, the device (`web` | `phone`) and the time;
  the screen says it is recorded with the staff member's account.
- Permissions: answering on the spot, sending the link again, marking as sorted need `asset:checkout`; reading the
  confirmation needs `asset:read`; all plans. Support sessions follow the existing rules (no new code).
- Mail, page, dialog, phone and notification texts in en, hi, es, fr, de, ar, bn; Latin digits in Bengali
  (`intlLocale`, ED-106); the public page works on a phone, in RTL, and passes axe.
- Migration **1080** (range 1080-1099), expand-only (ED-64 classifier green, no `-- contract:` marker). Numbering:
  **ED-109**, **AUDIT B.152**, **LEARN lesson 27**, guide **31**; docs say "Unreleased (in 0.8.13)" (`docs/VERSION.md`
  "## Unreleased (in 0.8.13)", `docs/guides/changelog.md` "## Unreleased, in 0.8.13").
- Commits: `git -c user.name=user4 -c user.email=milan@altisinfonet.in commit ...`; **no Co-Authored-By or any
  Claude/Anthropic line**. No new npm package; never `minimumReleaseAgeExclude`. Prettier on every touched file (CI fails
  on format).
- Never touch the founder's Docker stack (project `assettracker`, ports 3000/3001/3005/3006/5433/6432/1025/8025/9000/
  9001/8081). API e2e runs on your own `docker compose -p <yours>` with ports outside 58440-58639 and 50050-50249,
  `down -v` at the end; run e2e files as `pnpm --filter @assettracker/api test:e2e <files>`.
- Web tests: no long `userEvent.type` (use `paste` / `fireEvent.change` for long text), always wait for async values.
  `apps/web/e2e-real` specs are updated whenever a UI text they read moves.

## Review Focus

1. **A double click or a reload-and-press on the public page** (two POSTs with the same token): the second answers `200`
   with the recorded answer, writes no second history or audit row; a *different* second answer is `410` `used`.
   Pinned in Task 4.
2. **A mail scanner or link preview opening the link many times** (70 GETs from one address, also `HEAD`): nothing is
   answered or spent, the hand-over stays waiting, and a valid token never trips the throttle (only failures count).
   Pinned in Task 4.
3. **Undo right after a confirmation on the spot** (the check-out's undo toast still showing): the undo of the check-out
   succeeds (receipt history events are skipped by the "newest event" guard, the asset ETag did not change) and the
   hand-over's link dies with it. Pinned in Task 3.
4. **A receiver without an e-mail address** (most students): the check-out succeeds, no mail, no token,
   `acceptance_link_sent_at` stays null; Send the link again answers `409` with a sentence; the web success view and the
   asset page say "no e-mail address: let them confirm on this screen". Pinned in Tasks 4, 5 and 6.
5. **Bengali and Arabic organisations**: the mail and the public page are in the organisation's language with Latin
   digits in Bengali dates (no character in `[০-৯]`), the page is right-to-left in Arabic and passes axe. Pinned in
   Tasks 4 and 7.

---

### Task 1: Data layer (migration 1080, the token table, roles and retention lists)

**Files:**
- Create: `apps/api/migrations/1080_receiver_confirmation.sql`
- Modify: `apps/api/prisma/schema.prisma` (regenerated by `db:pull`, never by hand)
- Modify: `apps/api/src/db/maintenance.ts` (`IDENTITY_ROLE_PRIVILEGES`, `RETENTION_IDENTITY_TABLES`, the retention
  role's expected column grants on `app.assignment` if listed), `apps/api/src/retention/tenant-purge.ts`
  (`IDENTITY_TENANT_TABLES`), `apps/api/src/retention/person-erasure.ts`, `apps/api/src/app-review/reset.ts`,
  `apps/api/src/identity/identity-lookup.service.ts` (`SecurityEventInput.eventType` gains `'receipt_link_invalid'`),
  `apps/api/src/registry/asset-history.ts` (`HISTORY_EVENT_TYPES`)
- Test: `apps/api/test/lifecycle/receipt-data.e2e.test.ts`

**Interfaces — Produces:**
- `app.assignment` new nullable columns: `acceptance_answered_at timestamptz`, `acceptance_via text` in
  (`email`,`on_the_spot`), `acceptance_device text` in (`web`,`phone`), `acceptance_typed_name text` (`char_length`
  1-200), `acceptance_staff_user_id uuid` (FK `(tenant_id, acceptance_staff_user_id)` -> `app.user_account`),
  `acceptance_comment text` (`char_length <= 500`), `acceptance_link_sent_at timestamptz`, `acceptance_sorted_at
  timestamptz`, `acceptance_sorted_by uuid` (FK -> `app.user_account`); constraint `assignment_acceptance_via_chk
  check (acceptance_via is null or acceptance_answered_at is not null)`; partial index
  `assignment_acceptance_open_idx (tenant_id, acceptance_state) where checked_in_at is null and acceptance_state in
  ('pending','declined')`.
- `identity.receipt_token (token_hash bytea primary key, tenant_id uuid not null, assignment_id uuid not null,
  expires_at timestamptz not null, used_at timestamptz, answer text check (answer in ('confirmed','not_right')),
  created_at timestamptz not null default now(), foreign key (tenant_id, assignment_id) references app.assignment
  (tenant_id, id) on delete cascade)`, indexes `(tenant_id, assignment_id)` and `(expires_at)`, comment starting
  `non-tenant:` (schema lint). Grants: `app_identity` select, insert, update, delete; `app_retention` select, delete.
- `app.asset_history` event type check widened with `receipt_confirmed`, `receipt_reported`, `receipt_sorted` (drop and
  re-add on the parent, as 0130); `identity.security_event` event type check widened with `receipt_link_invalid` (the
  0210 list plus it). `app_retention` gets `update (acceptance_typed_name, acceptance_comment) on app.assignment`.
- `HISTORY_EVENT_TYPES` gains the three receipt types; `export const RECEIPT_HISTORY_TYPES = ['receipt_confirmed',
  'receipt_reported', 'receipt_sorted'] as const` in `asset-history.ts`.
- Person erasure: the erased person's assignments get `acceptance_typed_name = null, acceptance_comment = null`, and
  their `identity.receipt_token` rows are deleted (counted in the result like the other tables).

- [ ] **Step 1: Failing e2e** (`receipt-data.e2e.test.ts`, raw SQL as in `test/isolation/m5-isolation.e2e.test.ts`):
  an `acceptance_via = 'sms'` update fails with SQLSTATE `23514`; `acceptance_comment` of 501 characters fails `23514`;
  an `asset_history` insert with `event_type = 'receipt_reported'` succeeds; `app_user` gets `42501` on
  `select from identity.receipt_token`; `app_identity` can insert and select a token row; deleting nothing else, a
  tenant purge of the fixture tenant removes its token rows; erasing a person clears the two personal columns of their
  assignment and deletes its token; `app.schema_lint()` and the role audit (`auditRoles`) return no violation.
- [ ] **Step 2:** `pnpm --filter @assettracker/api test:e2e test/lifecycle/receipt-data.e2e.test.ts` -> FAIL.
- [ ] **Step 3:** Write the migration with the header comment style of `0420_webhooks.sql` (what the columns and the
  token table hold, why only a hash, "Expand-only (ED-64) ... Migration range 1080-1099 belongs to this change"); add
  the token table to the four code lists (before `tenant_directory` in the purge list).
- [ ] **Step 4:** Migrate your own database, `pnpm --filter @assettracker/api db:pull`; `git diff` of `schema.prisma`
  shows only the new columns, relations and model. `node apps/api/scripts/migration-classifier.mjs` classifies 1080 as
  expand. The e2e of Step 1 plus `test/retention` and `test/isolation` files green; `pnpm --filter @assettracker/api
  schema:lint` prints nothing.
- [ ] **Step 5:** Commit `feat(custody): receiver's confirmation columns and the link table (migration 1080, ED-109)`.

### Task 2: The organisation setting "Ask the receiver to confirm"

**Files:**
- Modify: `apps/api/src/lifecycle/custody-settings.ts`
- Create: `apps/api/src/lifecycle/custody-settings.test.ts`
- Test: `apps/api/test/lifecycle/receipt-settings.e2e.test.ts`

**Interfaces — Produces:**
- `export const RECEIVER_CONFIRMATION_MODES = ['off', 'categories', 'always'] as const`;
  `export interface ReceiverConfirmationSetting { mode: 'off' | 'categories' | 'always'; category_ids: string[] }`;
  `CustodySettings.receiver_confirmation: ReceiverConfirmationSetting`, default `{ mode: 'off', category_ids: [] }`.
- Input `receiver_confirmation` (optional): `mode` enum, `category_ids` array of uuid, at most 200, de-duplicated;
  `mode: 'categories'` with no id -> `422` at `/receiver_confirmation/category_ids` code `required`; an id that is not a
  live category of the organisation -> `422` at `/receiver_confirmation/category_ids/<i>` (`invalidRef`).
- `PUT` keeps the stored `receiver_confirmation` when the body omits it (the existing two keys keep their current
  replace semantics). `parseCustodySettings` reads the STORED value leniently (unknown keys stripped, each member parsed
  on its own), so a key written by a later release never resets the others.
- `export function asksConfirmation(s: CustodySettings, categoryId: string | null): boolean` — `always` -> true; `off`
  -> false; `categories` -> `category_ids.includes(categoryId)`.

- [ ] **Step 1: Failing tests.** Unit: `asksConfirmation` for the three modes (a null category with `categories` is
  false); `parseCustodySettings({ loan_reminder_days: 5, future_key: 1 })` keeps `5`; a stored
  `receiver_confirmation: { mode: 'nope' }` falls back to `off` while `loan_reminder_days` stays. E2E: `GET` answers
  `receiver_confirmation: { mode: 'off', category_ids: [] }`; `PUT` with `{ mode: 'categories', category_ids: [c] }`
  round-trips and writes audit `tenant_settings.custody_updated`; a later `PUT` of only the two old keys keeps it;
  `categories` with `[]` -> `422` code `required`; an archived category -> `422` at `/receiver_confirmation/category_ids/0`;
  a Technician (no `catalog:manage`) -> `403`.
- [ ] **Step 2:** `pnpm --filter @assettracker/api test -- custody-settings` and the e2e file -> FAIL.
- [ ] **Step 3:** Implement in `custody-settings.ts` (category check in the `put` transaction).
- [ ] **Step 4:** Both green, plus `test/lifecycle/contract-wave1.e2e.test.ts` and `test/loaners` e2e files.
- [ ] **Step 5:** Commit `feat(custody): the setting Ask the receiver to confirm (ED-109)`.

### Task 3: Answers on the spot, Mark as sorted, history and the "not right" notification

**Files:**
- Create: `apps/api/src/lifecycle/receipt/receipt-state.ts`, `receipt-state.test.ts`, `receipt.schemas.ts`,
  `receipt.service.ts`, `receipt.controller.ts`, `index.ts`
- Modify: `apps/api/src/lifecycle/lifecycle.module.ts`, `apps/api/src/lifecycle/custody.service.ts` (undo guard),
  `apps/api/src/registry/asset-history.ts` (system actor)
- Modify: `apps/api/src/notifications/types.ts`, `subscriptions.ts`, `templates.ts`, `locales/{hi,es,fr,de,ar,bn}.json`
- Test: `apps/api/test/lifecycle/receipt-spot.e2e.test.ts`

**Interfaces — Consumes:** Task 1 columns and `RECEIPT_HISTORY_TYPES`; `RegistryBase.record`, `writeAssetHistory`,
`loadAssignment`, `assetInScope`, `afterTenantCommit`, `IdentityDb`, `anyOf`, `payloadUser`, `holdersOf`.

**Interfaces — Produces:**
- `receipt-state.ts`: `export type ReceiptAnswer = 'confirmed' | 'not_right'`; `export function canAnswer(a: {
  asset_id: string | null; checked_in_at: Date | null; acceptance_state: string; acceptance_sorted_at: Date | null }):
  boolean` (open, an asset, `pending` or `declined`, not sorted); `export function canSort(a): boolean` (open,
  `declined`, not sorted); `export const stateAfter = (answer: ReceiptAnswer) => answer === 'confirmed' ? 'accepted' :
  'declined'`.
- `receipt.schemas.ts`: `onTheSpotSchema = z.strictObject({ answer: z.enum(['confirmed','not_right']), typed_name:
  trimmed 1-200 without `\p{Cc}`, comment: trimmed max 500 optional, device: z.enum(['web','phone']) })`.
- `asset-history.ts`: `export const SYSTEM_ACTOR = { system: true } as const`; `writeAssetHistory(trx, auth:
  AuthContext | typeof SYSTEM_ACTOR, entry)` writes `actor_type 'system'`, `actor_id null` for it.
- `ReceiptService extends RegistryBase` (provided and exported by `LifecycleModule`):
  - `detail(auth: AuthContext, assignmentId: string): Promise<ReceiptConfirmationDto>`
  - `answerOnTheSpot(auth: AuthContext, assignmentId: string, body: OnTheSpotBody): Promise<ReceiptConfirmationDto>`
  - `markSorted(auth: AuthContext, assignmentId: string): Promise<ReceiptConfirmationDto>`
  - `applyAnswer(trx: Tx, actor: AuthContext | typeof SYSTEM_ACTOR, a: AssignmentRow, input: { answer: ReceiptAnswer;
    via: 'email' | 'on_the_spot'; device?: 'web' | 'phone'; typedName?: string; staffUserId?: string; comment?: string
    }): Promise<void>` — sets `acceptance_state`, the answer columns (a confirmation clears the comment), `version + 1`
    on the assignment only; history `receipt_confirmed` / `receipt_reported` with payload `{ assignment_id, via,
    device? }` (no typed name, no words: personal data stays on the assignment); `record()` with entity `assignment`,
    verb `receipt_confirmed` / `receipt_reported`, `before/after: { acceptance_state }`, `meta: { via, device? }`, refs
    `{ assetId, personId, checkedOutBy }`; deletes the assignment's tokens with `afterTenantCommit` (identity pool).
  - `ReceiptConfirmationDto`: `{ assignment_id, asset_id, asset: { asset_tag, name, model_name }, person_id,
    person_name, checked_out_at, checked_out_by: { id, name } | null, state: 'pending' | 'accepted' | 'declined',
    answered_at, via, device, typed_name, staff_user: { id, name } | null, comment, sorted_at, sorted_by: { id, name } |
    null, link_sent_at, can_send_link: boolean }` (`can_send_link`: the person has an e-mail address and `canAnswer`).
- Routes (`ReceiptController`, tag Custody): `GET /v1/assignments/{id}/receipt` (`asset:read`, operation
  `getReceiptConfirmation`); `POST /v1/assignments/{id}/receipt/confirm-here` (`asset:checkout`,
  `@IdempotencyRequired`, 200, `answerReceiptOnTheSpot`); `POST /v1/assignments/{id}/receipt/sorted` (`asset:checkout`,
  `@IdempotencyRequired`, 200, `markReceiptSorted`). An assignment that is not an asset's, or outside the caller's
  location scope, is `404`; a closed, not-asked or sorted hand-over is `409 conflict` with a sentence.
- Mark as sorted: `acceptance_sorted_at/by`, history `receipt_sorted` `{ assignment_id }`, audit + outbox
  `assignment.receipt_sorted`, tokens deleted.
- Notification type `assignment.receipt_reported` in `types.ts`: label `'Hand-over reported as not right'`, description
  `'The person who received an asset said the hand-over is not right.'`, recipients `'The user who checked it out and
  the users who manage the organisation (Administrators).'`, `roleConfigurable: false`, defaults `{ inApp: true, email:
  'immediate', push: true }`. Subscription: event `assignment.receipt_reported`, recipients
  `anyOf(payloadUser('checkedOutBy'), holdersOf('organisation:manage'))`, vars `{ asset: 'CB-014 Chromebook 04',
  receiver, comment }` (comment `''` when none), entity the asset, link `/assets/view?id=<asset>`; `null` when the
  hand-over is no longer `declined` or is sorted. Texts: `notification.assignment.receipt_reported.title` `'Hand-over of
  {asset} reported as not right'`, `.body` `'{receiver} said it is not right. {comment}'`,
  `push.assignment.receipt_reported` `'A hand-over was reported as not right'`, in seven languages.
- `CustodyService.undo`: the "newest history event" query skips `RECEIPT_HISTORY_TYPES`.

- [ ] **Step 1: Failing unit tests** (`receipt-state.test.ts`): `canAnswer` true for `pending` and `declined` open,
  false for closed, `accepted`, `not_required`, sorted, accessory (`asset_id` null); `canSort` only for open unsorted
  `declined`; `stateAfter('not_right') === 'declined'`.
- [ ] **Step 2: Failing e2e** (`receipt-spot.e2e.test.ts`, fixtures of `test/lifecycle/support.ts`; a pending hand-over
  made with `acceptance_required: true` to a person):
  `confirm-here` `{ answer: 'confirmed', typed_name: 'Asha Roy', device: 'web' }` -> `200`, `state 'accepted'`,
  `via 'on_the_spot'`, `staff_user.id` = the caller, `typed_name 'Asha Roy'`; the asset's ETag is unchanged; history
  has `receipt_confirmed` with payload `{ assignment_id, via: 'on_the_spot', device: 'web' }` and no `Asha` in it;
  `typed_name: '   '` -> `422` at `/typed_name`; `comment` of 501 characters -> `422` at `/comment`;
  a Viewer -> `403`; tenant B's assignment id -> `404`; a location-scoped Technician outside the asset's site -> `404`;
  `not_right` with `comment: 'No charger'` -> `declined`, then the checked-out-by user and every Administrator get one
  `assignment.receipt_reported` notification whose body contains `No charger`, and nobody else;
  a later `confirmed` -> `accepted`, `comment` null, both history events kept;
  `sorted` on `declined` -> `sorted_at` set, history `receipt_sorted`; then `confirm-here` -> `409`; `sorted` on
  `pending` -> `409`; a closed hand-over -> `409`;
  **undo after confirm**: check out (pending), `confirm-here`, then `POST /v1/assets/{id}/undo-custody` with the
  check-out's ETag and assignment id -> `200` `undone: 'checkout'`.
- [ ] **Step 3:** Run both -> FAIL.
- [ ] **Step 4:** Implement the files above; register the controller and service in `LifecycleModule`; the type, its
  subscription and texts (machine draft for the six catalogues, Arabic plural forms as the other keys of `ar.json`).
- [ ] **Step 5:** `pnpm --filter @assettracker/api test -- receipt notifications` and
  `pnpm --filter @assettracker/api test:e2e test/lifecycle/receipt-spot.e2e.test.ts test/lifecycle/custody-undo.e2e.test.ts`
  green; `node scripts/ci/i18n-check.mjs` passes.
- [ ] **Step 6:** Commit `feat(custody): confirm a hand-over on the spot, report it, mark it as sorted (ED-109)`.

### Task 4: The e-mailed link: issue, mail, public page API, send again

**Files:**
- Create: `apps/api/src/lifecycle/receipt/receipt-links.ts` (token issue and the pre-tenant answer),
  `receipt-link.controller.ts`, `receipt-mailer.ts`
- Modify: `apps/api/src/lifecycle/receipt/receipt.service.ts`, `receipt.controller.ts`, `receipt.schemas.ts`,
  `apps/api/src/lifecycle/lifecycle.module.ts` (imports `AuthModule` for `ThrottleService` and `SecurityLogService`)
- Modify: `apps/api/src/mail/templates.ts`, `apps/api/src/mail/i18n.ts`, `apps/api/src/mail/locales/*.json`,
  `apps/api/src/mail/templates.test.ts`, `apps/api/src/platform/problem.ts` (`PROBLEM_CATALOG`)
- Test: `apps/api/test/lifecycle/receipt-links.e2e.test.ts`

**Interfaces — Consumes:** Task 3 (`applyAnswer`, `canAnswer`, `SYSTEM_ACTOR`); `generateToken`, `hashToken`,
`IdentityDb`, `afterTenantCommit`, `ThrottleService` (`blockedFor`, `hit`, `attempt`), `bucketKey`,
`SecurityLogService.record`, `organisationRegional`, `tenantTimeZone`, `mailDay`, `MAIL_SENDER`.

**Interfaces — Produces:**
- `export const RECEIPT_LINK_TTL_DAYS = 14; export const RECEIPT_TOKEN_KEEP_DAYS = 30;
  export const RECEIPT_SEND_MAX_PER_ADDRESS = 3; export const RECEIPT_LINK_MAX_FAILURES_PER_IP = 60;` (the reset
  link's numbers, `AUTH_THROTTLE_WINDOW_MINUTES` window).
- `ReceiptService.sendLink(trx: Tx, auth: AuthContext, a: AssignmentRow): Promise<'sent' | 'no-email'>` — no address
  -> `'no-email'`, nothing written; else sets `acceptance_link_sent_at = now()`, queues the mail in the tenant
  transaction and registers with `afterTenantCommit` one identity transaction that deletes the assignment's other
  unused tokens, deletes tokens with `expires_at < now() - 30 days` (any tenant), inserts the new one; a `23503` (the
  hand-over rolled back with a savepoint) is logged, never thrown.
- `ReceiptService.onHandOver(trx: Tx, auth: AuthContext, assignmentId: string): Promise<void>` = `sendLink` for a
  pending assignment (no throttle: bounded by check-outs).
- `ReceiptService.sendAgain(auth: AuthContext, assignmentId: string): Promise<ReceiptConfirmationDto>` — needs
  `canAnswer`; throttled per address (`receipt-send:email:<bucketKey(email)>`, max 3) -> `429` with `Retry-After`; no
  address -> `409 conflict` "<name> has no e-mail address. Add one on their page, or let them confirm on this screen.";
  audit + outbox `assignment.receipt_link_sent` (no address in it). Route `POST /v1/assignments/{id}/receipt/send-link`
  (`asset:checkout`, `@IdempotencyRequired`, 200, `sendReceiptLink`).
- Mail template `custody.receipt-request`: `{ tenantName, handedOverBy, asset, handedOverOn, confirmUrl, expiresOn }`
  (`asset` = `CB-014 (Chromebook 04)` or the tag alone). English: subject `'Please confirm you received {asset}'`;
  intro `'{handedOverBy} gave you {asset} on {handedOverOn}. Please confirm you received it.'`; button `'Open'`; note
  `'Opening the link changes nothing: you answer on the page. The link works once, until {expiresOn}.'`; footer
  `'Sent for {tenantName}.'`. `confirmUrl = WEB_BASE_URL + '/confirm-receipt?token=' + token`. Language and format:
  `organisationRegional(trx)`; dates with `mailDay` in the organisation's time zone.
- `ReceiptMailer.receiptRequest(input: { to: string; tenantName: string; handedOverBy: string; assetTag: string;
  assetName: string | null; handedOverAt: Date; token: string; expiresAt: Date }): Promise<void>`.
- Problem code `receipt-link-closed` (410, title `'Link no longer works'`) with extensions `reason: 'expired' | 'used' |
  'ended' | 'answered'` and `ask: string` (who handed it over, else the organisation's name). An unknown token is the
  existing `404 token-invalid`.
- Public routes (`ReceiptLinkController`, `@Controller('receipt-links')`, `@Public()`, `@NoStore()`):
  `GET /v1/receipt-links/{token}` (`getReceiptLink`) -> `ReceiptLinkDto { organisation_name, language, locale,
  time_zone, asset: { asset_tag, name, model_name }, handed_over_by, handed_over_at, expires_at }`;
  `POST /v1/receipt-links/answer` (`answerReceiptLink`) body `{ token, answer: 'confirmed' | 'not_right', comment? }`
  -> `200 { answer, answered_at }`. Resolution order: throttle check (`receipt:ip:<ip>`), hash lookup on the identity
  pool, then `withTenantTx({ tenantId })` without an actor; failures `hit` the bucket and record security event
  `receipt_link_invalid`. POST spends the token (`updateMany ... where used_at is null and expires_at > now()`, setting
  `used_at` and `answer`) then calls `applyAnswer(trx, SYSTEM_ACTOR, a, { answer, via: 'email', comment })`. A used
  token whose `answer` equals the request answers `200` with the stored answer and writes nothing.

- [ ] **Step 1: Failing unit test** (`templates.test.ts`): `renderTemplate('custody.receipt-request', ...)` in `en`
  contains `Rahul Das gave you CB-014 (Chromebook 04) on` and one button `Open`; in each of the seven languages no `{`
  is left; the `bn` rendering of `handedOverOn` has no character in `[০-৯]`; the `ar` mail is `dir="rtl"`.
- [ ] **Step 2: Failing e2e** (`receipt-links.e2e.test.ts`; read the link from `testPorts.mail.sent`):
  a pending check-out to a person with an address queues exactly one `custody.receipt-request` mail to that address and
  sets `acceptance_link_sent_at`; to a person without one: no mail, no token row, `link_sent_at` null;
  `GET` with the token -> `200` with the asset and `handed_over_by`, and `JSON.stringify(body)` contains neither the
  person's name nor the address; **70 GETs** from one address -> all `200`, state still `pending`, token unused;
  `POST` `confirmed` -> `200`, state `accepted`, `via 'email'`, history actor `system`; the same POST again -> `200`
  with the same `answered_at`, still one `receipt_confirmed` history row; a POST `not_right` with that token -> `410`
  `reason 'used'`;
  expired (token row `expires_at` moved to the past) -> `410 reason 'expired'` with `ask` = the staff member's name;
  after a check-in -> `410 'ended'`; after `confirm-here` -> `410` (token gone: `404`); Send the link again -> the old
  token `404`, the new one works; sorted -> `410 'answered'`;
  an unknown token -> `404 token-invalid` and a `receipt_link_invalid` security event; 60 unknown tokens from one
  address -> the 61st request `429`;
  `send-link` 4 times for one address in the window -> the 4th `429`; for a person without an address -> `409`;
  a token of tenant A never shows tenant B's data (the token resolves its own tenant only; B's assignment ids are not
  reachable through it).
- [ ] **Step 3:** Run both -> FAIL.
- [ ] **Step 4:** Implement; add the template schema, layout and `en` keys in `mail/i18n.ts`, then the six JSON files.
- [ ] **Step 5:** `pnpm --filter @assettracker/api test -- templates receipt` and
  `pnpm --filter @assettracker/api test:e2e test/lifecycle/receipt-links.e2e.test.ts test/lifecycle/receipt-spot.e2e.test.ts test/auth/auth-flow.e2e.test.ts`
  green.
- [ ] **Step 6:** Commit `feat(custody): the receiver confirms from an e-mailed one-time link (ED-109)`.

### Task 5: Wiring into check-out, transfer, loans and undo; the list filter; the contract

**Files:**
- Modify: `apps/api/src/lifecycle/schemas.ts` (`transferSchema`), `apps/api/src/lifecycle/custody.service.ts`,
  `apps/api/src/lifecycle/assignments.ts`, `apps/api/src/loaners/schemas.ts`, `apps/api/src/loaners/loans.service.ts`
- Modify: `apps/api/src/registry/schemas.ts` (`assetListSchema`), `asset-queries.ts` (`assetConditions`,
  `openAssignmentSummaries`, `AssignmentSummaryDto`), `asset-selection.ts` (`ASSET_SELECTION_KEYS`)
- Modify: `docs/engineering/tools/gen.mjs` (a `// [V1.1-RECEIPT] BEGIN ... END` block placed BEFORE `[M5-API-DOCS]`,
  plus the inline enum lists of `HistoryEvent.event_type` and the history `event_type` query parameter), then regenerate
  `docs/engineering/openapi.yaml`, `packages/api-client/src/generated/schema.ts`, `docs/API.md`,
  `docs/developers/errors.md`, `docs/developers/axemtra.postman_collection.json`
- Test: `apps/api/test/lifecycle/receipt-custody.e2e.test.ts`

**Interfaces — Consumes:** Tasks 2-4 (`asksConfirmation`, `ReceiptService.onHandOver`).

**Interfaces — Produces:**
- `transferSchema` gains `acceptance_required: z.boolean().optional()`. Check-out and transfer store `pending` only
  when the flag is true AND the target is a person; then call `receipts.onHandOver` as the last step of the transaction.
- `loanerCheckoutSchema` and `quickLoanSchema` gain `acceptance_from_setting: z.boolean().optional()`: when true,
  `LoansService` passes `acceptance_required: asksConfirmation(settings, asset.category_id)` per device to
  `custody.checkout`; absent or false -> not asked.
- Undo of a check-in or transfer copies `acceptance_state` and every answer column (`answered_at`, `via`, `device`,
  `typed_name`, `staff_user_id`, `comment`, `sorted_at`, `sorted_by`) to the re-opened assignment; NOT
  `acceptance_link_sent_at` (null: the old link died with the old assignment). No mail is sent by an undo.
- `AssignmentRow` / `assignmentDto` / schema `Assignment` gain `acceptance_link_sent_at: string | null`;
  `AssignmentSummaryDto` / schema `AssignmentSummary` (`Asset.current_assignment`) gains `acceptance_state`.
- `assetListSchema.confirmation: csv(z.enum(['waiting', 'reported'])).optional()`: `waiting` = an open assignment with
  `acceptance_state = 'pending'`; `reported` = open, `declined`, `acceptance_sorted_at is null`; both = either. Also an
  `ASSET_SELECTION_KEYS` entry.
- Contract: the six operations of Tasks 3-4 with schemas `ReceiptConfirmation`, `ReceiptOnTheSpotRequest`,
  `ReceiptLink`, `ReceiptLinkAnswerRequest`, `ReceiptLinkAnswerResult` (the two public ones `security: []`);
  `CustodySettings` / `CustodySettingsUpdate` gain `receiver_confirmation`; `CheckoutRequest.acceptance_required`
  described as "Ask the receiver to confirm (a person only; ignored for a location or an asset). Sends the e-mail link
  when the person has an address."; `TransferRequest.acceptance_required`; `LoanerCheckoutRequest` /
  `QuickLoanRequest.acceptance_from_setting`; the history event types and their payloads; `confirmation` on
  `listAssets` and the selection filter; problem `receipt-link-closed`.

- [ ] **Step 1: Failing e2e** (`receipt-custody.e2e.test.ts`): check-out to a person with `acceptance_required: true`
  -> `assignment.acceptance_state 'pending'`, `acceptance_link_sent_at` set, `asset.current_assignment.acceptance_state
  'pending'`; to a location with the flag -> `not_required`, no mail; without the flag -> `not_required`; transfer to a
  person with the flag -> `pending` and a mail; quick loan with `acceptance_from_setting: true` and the setting
  `categories: [Chromebooks]` -> the Chromebook `pending`, the projector `not_required`; the same without the flag ->
  both `not_required`; undo of a check-in of an `accepted` hand-over -> the re-opened assignment is `accepted` with the
  same `typed_name` and `link_sent_at` null, and no new mail; `GET /v1/assets?confirmation=waiting` lists the pending
  asset only, `?confirmation=reported` the declined unsorted one only (not the sorted one), `?confirmation=waiting,reported`
  both; `?confirmation=nope` -> `422`; a label batch selection with `{ confirmation: ['waiting'] }` selects the same ids.
- [ ] **Step 2:** Run -> FAIL.
- [ ] **Step 3:** Implement the wiring, DTO fields and filter; the `gen.mjs` block (plain-word descriptions: what the
  receiver sees, that opening the link changes nothing, the 14 days); regenerate:
  `node docs/engineering/tools/gen.mjs docs/engineering/openapi.yaml`, `pnpm --filter @axemtra/api-client generate`,
  `node docs/engineering/tools/gen-api-md.mjs`, `node docs/engineering/tools/gen-dev-docs.mjs`.
- [ ] **Step 4:** `npx -y @redocly/cli@2.79.0 lint docs/engineering/openapi.yaml`; `gen-api-md.mjs --check` and
  `gen-dev-docs.mjs --check` pass; `pnpm --filter @assettracker/api test` and
  `pnpm --filter @assettracker/api test:e2e test/lifecycle/receipt-custody.e2e.test.ts test/lifecycle/custody.e2e.test.ts test/lifecycle/custody-undo.e2e.test.ts test/conformance/conformance.e2e.test.ts test/isolation/route-replay.e2e.test.ts`
  plus the `test/loaners` and `test/importer` files green (the import still sends no flag: no mail).
- [ ] **Step 5:** Commit `feat(custody): ask on check-out, transfer and loans; the Confirmation filter; contract (ED-109)`.

### Task 6: Web, staff side (setting, dialog, on-the-spot screen, asset page, History, filter, pool desk)

**Files:**
- Create: `apps/web/src/lib/custody/receipt-api.ts`, `apps/web/src/lib/custody/receipt.ts`,
  `apps/web/src/components/settings/receiver-confirmation.tsx`, `apps/web/src/components/custody/hand-over-form.tsx`,
  `apps/web/src/components/custody/receipt-status.tsx`, `apps/web/src/app/(app)/hand-over/page.tsx`,
  `apps/web/src/app/(app)/hand-over/hand-over-screen.tsx`, `apps/web/src/mocks/receipt-handlers.ts`,
  tests `apps/web/src/components/custody/hand-over-form.test.tsx`, `apps/web/src/components/custody/receipt-status.test.tsx`,
  `apps/web/src/lib/custody/receipt.test.ts`, `apps/web/e2e/receiver-confirmation.spec.ts`
- Modify: `apps/web/src/components/custody/custody-dialog.tsx` (+ `custody-dialog.test.tsx`),
  `apps/web/src/components/settings/custody-defaults.tsx`, `apps/web/src/app/(app)/settings/organisation-screen.tsx`,
  `apps/web/src/components/registry/asset-details.tsx`, `apps/web/src/components/registry/history-timeline.tsx`
  (+ `history-timeline.test.tsx`), `apps/web/src/app/(app)/assets/assets-table.tsx`,
  `apps/web/src/lib/registry/asset-view.ts` (+ test), `apps/web/src/app/(app)/loaners/desk/desk-screen.tsx`,
  `apps/web/src/lib/routes.ts`, `apps/web/src/mocks/handlers.ts`, `apps/web/src/mocks/m2-handlers.ts` (check-out,
  transfer, loans and custody settings honour the new fields), `apps/web/src/i18n/messages/{lifecycle,registry}.ts`,
  `apps/web/src/i18n/locales/{hi,es,fr,de,ar,bn}.json`, `apps/web/src/lib/ui-actions.ts` (regenerated)

**Interfaces — Consumes:** generated types `components['schemas']['ReceiptConfirmation' | 'ReceiptOnTheSpotRequest' |
'CustodySettings']` (Task 5); `useCustodySettings`, `useUndoToast`, `createKeyKeeper`.

**Interfaces — Produces:**
- `receipt-api.ts`: `receiptKeys.detail(assignmentId)`; `receiptApi.{ detail(id), confirmHere(id, body, { idempotencyKey
  }), sendLink(id, { idempotencyKey }), markSorted(id, { idempotencyKey }) }`.
- `receipt.ts`: `asksConfirmation(settings: CustodySettings | undefined, categoryId: string | null): boolean` (same
  rule as the API; unknown settings -> false); `receiptView(d: ReceiptConfirmation): 'waiting' | 'confirmed' |
  'reported' | 'sorted'`.
- `routes.handOver(assignmentId: string)` -> `/hand-over?assignment=<id>`.
- Settings card **Ask the receiver to confirm** (radio Off / For these categories / Always; a category multi-select
  when "For these categories"), saved with the other custody defaults through one `PUT` that sends the whole object;
  read-only without `catalog:manage`.
- Dialog: in Check out and Transfer, when the target is a person, a tick box **Ask {name} to confirm**, ticked from
  `asksConfirmation` (bulk: ticked when any selected asset asks; untouched, each asset follows its own category;
  touched, the choice applies to all), sent as `acceptance_required`. A SINGLE successful check-out or transfer with a
  `pending` answer does not close the dialog: it shows a success view (the undo toast is still offered) with "We
  e-mailed {name} a link" or "{name} has no e-mail address", and the primary button **Let {name} confirm now** ->
  `routes.handOver(assignment.id)`; **Done** closes. Bulk keeps today's toast and closes.
- Hand-over screen (`hand-over-form.tsx`, used by the route): the asset (tag, name, model), "{staff} is giving you
  {tag}", tick box **I received {tag}**, **Your name** (required), **Confirm** (disabled until ticked), a small **This
  isn't right** link that reveals **What's wrong?** (500 characters, a counter) and **Send**; the line "This is recorded
  with {staff}'s account."; posts `device: 'web'`; then a large "Thank you" state with **Back to the asset**. A closed or
  answered hand-over shows one sentence and the link back.
- `receipt-status.tsx` in **Where and who** (asset page) while `current_assignment.acceptance_state !==
  'not_required'`: "Waiting for confirmation · link sent {day}" (or "not sent: no e-mail address") with **Send the link
  again** and **Confirm on this screen**; "Confirmed by {typed_name} (on {staff}'s screen), {date time}" or "Confirmed
  by e-mail link, {date time}"; a red "Reported as not right by {person}: {words}" with **Confirm on this screen**,
  **Send the link again** and **Mark as sorted**; "Sorted by {user}, {date}". Buttons only with `asset:checkout`; Send
  the link again disabled with the reason when `can_send_link` is false.
- History: sentences for `receipt_confirmed` ("Receipt confirmed, on the spot (web)" / "by e-mail link"),
  `receipt_reported`, `receipt_sorted`, in the `custody` filter group, with icons.
- Asset list: filter **Confirmation** (Any / Waiting / Reported as not right) -> `confirmation`; list state key
  `confirmation: '' | 'waiting' | 'reported'`, link `?confirmation=`, kept in saved views (`sanitiseState`).
- Pool desk sends `acceptance_from_setting: true` on both loan calls.
- Mock: pending hand-overs per asset in memory; a person whose e-mail is empty gets no link; the seed has one waiting
  and one reported hand-over.

- [ ] **Step 1: Failing tests.** `receipt.test.ts`: the three modes of `asksConfirmation`, `receiptView` for each state.
  `custody-dialog.test.tsx` (MSW): with the setting `always`, choosing a person shows **Ask Asha to confirm** ticked
  and the POST body has `acceptance_required: true`; choosing a location hides it; unticking sends `false`; after the
  check-out the success view shows **Let Asha confirm now** and links to `/hand-over?assignment=<id>`; with the setting
  `off` the dialog closes as today. `hand-over-form.test.tsx`: **Confirm** stays disabled until ticked; an empty name
  shows the required error and sends nothing; a 501-character "What's wrong?" (set with `fireEvent.change`) is refused;
  the POST body is `{ answer: 'confirmed', typed_name: 'Asha', device: 'web' }`. `receipt-status.test.tsx`: each of
  the four states renders its sentence; Send the link again is disabled with the no-address reason.
  `history-timeline.test.tsx`: the three new events render their sentence. `asset-view.test.ts`:
  `stateFromLink(?confirmation=reported)` and `toAssetQuery` give `confirmation: ['reported']`.
  `receiver-confirmation.spec.ts` (mock API): set the setting to Always, check out to a person, confirm on the spot,
  see "Confirmed by" on the asset page and "Receipt confirmed" in History; filter the list by Waiting; axe finds no
  violation on the hand-over screen; in Arabic it is right-to-left.
- [ ] **Step 2:** `pnpm --filter @assettracker/web test -- receipt custody-dialog hand-over history-timeline asset-view`
  -> FAIL.
- [ ] **Step 3:** Implement; English keys next to the existing `custody.*` (`messages/lifecycle.ts`) and
  `assetView.events.*` (`messages/registry.ts`), then the six locale files (Latin digits in `bn.json`).
- [ ] **Step 4:** `pnpm --filter @assettracker/web typecheck lint test` green; `node scripts/ci/ui-api-parity.mjs
  --write` then `node scripts/ci/ui-api-parity.mjs` passes; `pnpm --filter @assettracker/web test:e2e` for
  `receiver-confirmation`, `custody`, `custody-decisions`, `loaners` green; any `apps/web/e2e-real` spec reading a
  moved text updated.
- [ ] **Step 5:** Commit `feat(web): ask the receiver to confirm, confirm on this screen, the asset page states (ED-109)`.

### Task 7: Web, the public page `/confirm-receipt`

**Files:**
- Create: `apps/web/src/app/confirm-receipt/page.tsx`, `apps/web/src/app/confirm-receipt/confirm-receipt-screen.tsx`,
  `apps/web/src/app/confirm-receipt/confirm-receipt-screen.test.tsx`, `apps/web/src/lib/custody/receipt-link-api.ts`,
  `apps/web/src/mocks/receipt-link-handlers.ts`, `apps/web/e2e/confirm-receipt.spec.ts`
- Modify: `apps/web/src/lib/routes.ts`, `apps/web/src/mocks/handlers.ts`, `apps/web/src/i18n/messages/lifecycle.ts`,
  `apps/web/src/i18n/locales/*.json`

**Interfaces — Consumes:** `ReceiptLink`, `ReceiptLinkAnswerResult` (Task 5); `AuthLayout` / `AuthCard`,
`I18nProvider`, `DocumentLanguage`, `toUiError`.

**Interfaces — Produces:**
- `receiptLinkApi.{ show(token): Promise<ReceiptLink>; answer(body: { token: string; answer: 'confirmed' | 'not_right';
  comment?: string }): Promise<ReceiptLinkAnswerResult> }` — same-origin `/v1`, no session, no CSRF header needed beyond
  what `authApi` sends for public calls.
- The screen (outside the `(app)` group, like `/invitation`): reads `?token=`; while loading a skeleton; on `200` it
  renders inside `<I18nProvider>` with the answer's `language`, `locale`, `time_zone` and `<DocumentLanguage>`: the
  organisation's name, the asset (tag, name, model), "{handed_over_by} handed this to you on {day}", **I received it**
  and **This isn't right** (opens **What's wrong?**, optional, 500 characters, then **Send**); after the answer a
  thank-you sentence and nothing to press. `410` -> one sentence per `reason` naming `ask` ("This link has expired. Ask
  Rahul Das for a new one." etc.); `404` -> "This link is not valid. Ask the person who handed you the item.";
  `429` -> "Too many tries. Try again in a few minutes."; the page never shows a navigation or sign-in prompt.
- Mock tokens: `demo-open`, `demo-expired`, `demo-used`, `demo-ended`, and `demo-open-ar` / `demo-open-bn` (Arabic and
  Bengali organisations).

- [ ] **Step 1: Failing tests.** `confirm-receipt-screen.test.tsx` (MSW): `demo-open` shows the asset tag and the two
  buttons and sends NO answer on load; **I received it** posts `{ token, answer: 'confirmed' }` once (a second click
  while busy sends nothing) and shows the thank-you; **This isn't right** with words posts `answer: 'not_right'` and
  the comment; `demo-expired` shows "Ask Rahul Das"; an unknown token shows the not-valid sentence; `demo-open-bn`
  shows the date with Latin digits. `confirm-receipt.spec.ts`: a phone-sized viewport (390x844) shows both buttons
  without horizontal scroll; `demo-open-ar` sets `<html dir="rtl">`; axe finds no violation in English and Arabic.
- [ ] **Step 2:** `pnpm --filter @assettracker/web test -- confirm-receipt` -> FAIL.
- [ ] **Step 3:** Implement; English keys `receiptLink.*`, then the six locale files.
- [ ] **Step 4:** `pnpm --filter @assettracker/web typecheck lint test` green; `node scripts/ci/i18n-check.mjs --set
  web` and `node scripts/ci/rtl-check.mjs --set web` pass; `pnpm --filter @assettracker/web test:e2e` for
  `confirm-receipt` and `a11y-auth` green.
- [ ] **Step 5:** Commit `feat(web): the receiver's confirmation page, no login (ED-109)`.

### Task 8: Phone (tick box, done screen, hand-over screen, asset card, loan desk)

**Files:**
- Create: `apps/mobile/src/lib/receipt-api.ts`, `apps/mobile/src/lib/receipt-api.test.ts`,
  `apps/mobile/src/screens/HandOverScreen.tsx`, `apps/mobile/src/app/(app)/hand-over/[assignment].tsx`,
  `apps/mobile/src/screens/hand-over-screen.test.tsx`
- Modify: `apps/mobile/src/lib/custody.ts` (`CheckoutForm` / `TransferForm` gain `askToConfirm: boolean`;
  `checkoutBody` / `transferBody` send `acceptance_required` when the target is a person), `apps/mobile/src/lib/custody-api.ts`
  (`custodySettings(api): Promise<{ defaultDays: number | null; receiver: ReceiverConfirmationSetting | null }>`
  replacing `custodyDefaultDays`), `apps/mobile/src/screens/CustodyScreen.tsx` (tick box, `DoneView`, `QueuedView`),
  `apps/mobile/src/screens/AssetCardScreen.tsx`, `apps/mobile/src/screens/LoanDeskScreen.tsx` / `apps/mobile/src/lib/actions.ts`
  (loan bodies send `acceptance_from_setting: true`), `apps/mobile/src/i18n/messages/{custody,en,hi,es,fr,de,ar,bn}.ts`,
  `apps/mobile/src/screens/custody-screens.test.tsx`, `apps/mobile/src/lib/custody.test.ts`

**Interfaces — Consumes:** Task 5 contract (generated client types); `outbox.submit`; `undoCustody`.

**Interfaces — Produces:**
- `receipt-api.ts`: `receiptDetail(api, assignmentId): Promise<ReceiptConfirmation>`;
  `confirmHere(api, assignmentId, body: { answer: 'confirmed' | 'not_right'; typed_name: string; comment?: string },
  key: string): Promise<ReceiptConfirmation>` (always `device: 'phone'`); `sendReceiptLink(api, assignmentId, key)`.
  These are live calls, not queued: an answer needs the receiver in front of the phone.
- Check out / Transfer sheet: the tick box **Ask {name} to confirm** for a person target, default from the settings
  read when the sheet opens (unknown or offline -> unticked).
- `DoneView`: when `done.assignment.acceptance_state === 'pending'`, **Let {name} confirm now** opens
  `/hand-over/<assignment id>`; `QueuedView` adds "You can confirm once this is sent" when the queued body asked.
- `HandOverScreen`: the same content and rules as the web hand-over form, large touch targets, the keyboard does not
  cover **Confirm**; a failure keeps what was typed.
- Asset card: while the open hand-over is `pending` or `declined`, a line with its state and **Confirm on this screen**.

- [ ] **Step 1: Failing tests.** `custody.test.ts`: `checkoutBody` with a person and `askToConfirm` has
  `acceptance_required: true`, with a location has no `acceptance_required`. `custody-screens.test.tsx`: with the
  setting `always` the tick box is ticked for a person; after a done check-out the button **Let Asha confirm now** is
  shown; a queued check-out shows "You can confirm once this is sent" and no button. `hand-over-screen.test.tsx`:
  Confirm disabled until ticked; empty name blocks; the request body has `device: 'phone'`; a `409` shows the API's
  sentence. `receipt-api.test.ts`: `confirmHere` sends the `Idempotency-Key` it is given.
- [ ] **Step 2:** `pnpm --filter @assettracker/mobile test -- custody hand-over receipt` -> FAIL.
- [ ] **Step 3:** Implement; texts in the eight message files (Latin digits in Bengali).
- [ ] **Step 4:** `pnpm --filter @assettracker/mobile typecheck lint test` green.
- [ ] **Step 5:** Commit `feat(mobile): ask the receiver to confirm and let them confirm on the phone (ED-109)`.

### Task 9: Docs

**Files:** `docs/engineering/decisions.md` (ED-109), new guide `docs/guides/31-receivers-confirmation.md` and its row
in `docs/guides/README.md`, pointers from `docs/guides/04-run-a-loaner-day.md` and `docs/guides/12-set-up-your-organisation.md`
(where Settings > Organisation is described), `docs/legal/data-inventory.md`, `docs/LEARN.md` (lesson 27),
`docs/VERSION.md` ("## Unreleased (in 0.8.13)"), `docs/guides/changelog.md` ("## Unreleased, in 0.8.13"),
`docs/developers/changelog.md`, `docs/API.md` (prose around the generated table), `docs/STATUS.md`, `docs/FEATURES.md`,
`docs/AUDIT.md` (B.152), `docs/V2-PLAN.md` and `docs/PRODUCT-V1-V2-V3.md` (V1.1-6 built).

- [ ] **Step 1:** ED-109 records what the spec left to the builder: the columns and `identity.receipt_token`; the six
  endpoint paths; the setting stored in the settings JSON with PUT keeping it when omitted; a non-person target ignores
  the flag; loans use `acceptance_from_setting` (the desk does not know each device's category before the scan); one
  mail per asset in bulk; the on-the-spot success view only for a single check-out; Sorted is final; the history
  payloads hold no typed name or words; undo copies the answer but not the link; the throttle numbers (60 failures per
  address, 3 sends per address, the reset window); a repeat POST with the same answer is a replay.
- [ ] **Step 2:** Guide 31: what the receiver sees (the mail, the page, the two buttons), turning it on (Off, For these
  categories, Always), the tick box, confirming on this screen (web and phone, what is recorded), the asset page states,
  Send the link again, This isn't right and who is told, Mark as sorted, the Confirmation filter, what undo does,
  questions (no e-mail address, the link expired, a mail scanner). Data inventory: the typed name and the words, kept
  with the hand-over, exported, cleared by the erasure of the person; the link table (hashes, 30 days after expiry).
  LEARN lesson 27: "One-time links, and why opening a link must never press a button" (scanners and previews follow
  links; GET shows, POST acts; hash only; single use; expiry).
- [ ] **Step 3:** Changelogs, VERSION, STATUS, FEATURES, AUDIT B.152 (the security points: token hash only and
  pre-tenant resolution on the sign-in role, GET never answers, single use and replay, throttling and the security
  event, no receiver name or address on the public page, RLS for everything after the lookup).
- [ ] **Step 4:** `node docs/engineering/tools/gen-api-md.mjs --check` and `gen-dev-docs.mjs --check` pass; every link
  in the new guide resolves; prettier on the touched Markdown.
- [ ] **Step 5:** Commit `docs: receiver's confirmation in the guides, changelogs, ED-109, B.152, lesson 27`.

---

## Self-review

- **Spec coverage:** setting Off / categories / Always in the custody settings, `catalog:manage` (Tasks 2, 6); tick box
  from the setting in single and bulk check-out, transfer, pool desk without a tick box, flag-less check-outs not asked
  (5, 6, 8); e-mail with one **Open** button in the organisation's language, the page with the two buttons and the 500
  characters, once / 14 days / dies when the hand-over ends or is answered, the sentence naming who to ask, invitation
  pattern, throttle, students get mails, Send the link again (4, 5, 7); on the spot from the success views and the asset
  page, stored name / staff / device / time, the "recorded with" line, offline phone sentence (3, 6, 8); asset page
  states, two (three) history events, the Confirmation filter in saved views (3, 5, 6); "This isn't right": declined,
  asset stays out, notification to the checker and the administrators, confirm later replaces the report, Mark as
  sorted (3); ending a hand-over, undo rules, a confirmation keeps the undo toast (3, 5); data, token deletion after 30
  days, data inventory and erasure (1, 4, 9); all plans and the permissions (3, 4); seven languages, RTL, axe (3, 4, 6,
  7, 8); tests with fake mail (4); docs (9).
- **Types:** `ReceiptAnswer`, `ReceiptConfirmationDto` / schema `ReceiptConfirmation`, `ReceiptService.{ detail,
  answerOnTheSpot, markSorted, applyAnswer, sendLink, onHandOver, sendAgain }`, `SYSTEM_ACTOR`,
  `RECEIPT_HISTORY_TYPES`, `asksConfirmation`, `acceptance_from_setting`, `confirmation` and the operation ids are
  defined once and used with the same names later.
- **Review Focus:** each line has its test: 1, 2 and 5 (mail) in Task 4; 3 in Task 3; 4 in Tasks 4, 5 and 6; 5 (page)
  in Task 7.
