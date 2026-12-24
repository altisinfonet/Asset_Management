# Sales demo organisation with a reset button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One organisation on the live service, "Axemtra Sales Demo", full of the same fake data as the local demo,
where the founder signs in as its Owner to show prospects every screen. A **Reset demo data** button in the operator
console puts it back exactly as it was. Inside it, payments, the actions a reset cannot undo, and mail to anyone but
the founder are switched off.

**Architecture:** The App Review wipe (`apps/api/src/app-review/reset.ts`) moves into a shared core
(`apps/api/src/demo/`) without changing App Review's behaviour. A new `apps/api/src/sales-demo/` unit uses that core
with its own keep lists. It keeps only the Owner's login and restores every kept setting to the demo defaults. It has
its own CLI (`demo:sales-tenant`) and a system job `sales_demo.reset` that runs in the scheduler (retention role,
ED-62). The operator endpoint does not reset anything itself: it checks the mark, writes a
`demo_reset_requested` operator audit row and queues the job (`202`). The job writes the result row
(`demo_reset`, with the counts or the reason), and a `GET` reads the two rows back for the console. The mark stays
`app.tenant.settings.sales_demo = true`. One expand-only migration adds a copy of the demo kind to the
control-plane overview (for the badge) and a `dropped` state for queued mail (the mail rule).

**Tech Stack:** TypeScript, NestJS 12 + Fastify, Prisma 7 (schema pulled from SQL migrations), Postgres 18 with FORCE
RLS and the roles `app_user` / `app_identity` / `app_retention` / `app_operator`, pg-boss 12, vitest (unit + e2e),
Next.js static export, MSW mock API, Playwright + axe, `docs/engineering/tools/gen.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-24-sales-demo-organisation-design.md`

## Global Constraints

- **The mark:** `app.tenant.settings.sales_demo = true`. Only `demo:sales-tenant` sets it, no endpoint writes it, and
  every reset refuses an organisation without it. The CLI refuses to mark an organisation marked `app_review`, and
  `demo:review-tenant` refuses one marked `sales_demo`.
- **Organisation:** name **"Axemtra Sales Demo"**, default slug `sales-demo`, fake domain `sales-demo.example`
  (RFC 2606). It is on Pro through `identity.tenant_plan` (`payment: 'none'`, `note: 'Sales demo organisation'`,
  `updated_by: 'cli:demo:sales-tenant'`, ED-77), with **one** login holding the Owner role (`tenant_admin`,
  "Administrator").
- **App Review is unchanged:** its exported names, behaviour, nightly job and `test/app-review/app-review.e2e.test.ts`
  stay as they are, without editing that test.
- **The roles stay as they are (ED-62):** the delete runs as `app_retention` under the organisation's RLS context in
  ONE statement; the refill runs as `app_user` in ONE tenant transaction; sign-in rows go through `app_identity`. The
  API process never gets `RETENTION_DATABASE_URL`, and no role gains a membership.
- **The Owner keeps:** user row, role, notification choices, phones, sessions, two-step sign-in (`mfa_factor`,
  `mfa_recovery_code`, `mfa_challenge`, `user_account.mfa_enabled`), federated sign-in links and password. A reset
  never turns two-step sign-in off and never sets an MFA policy.
- **Text that must appear exactly as written:**
  - Confirmation: "This deletes everything in {name} and fills it with fresh demo data. Your Owner login stays."
  - After a reset: "Done: demo data reset" with the time.
  - Payments refused: "This is the demo organisation; payments are switched off."
  - Badge: **Demo**. Button: **Reset demo data**. While it runs: "Resetting…". On failure: "Failed" with the reason.
- **Mail:** in an organisation marked `sales_demo`, a mail goes out only when its recipient equals the Owner login's
  address, compared case-insensitively after trimming. Every other mail gets `status = 'dropped'` before the
  transport, and its stored message is removed. The log line carries the mail id and template, never an address.
- **Web texts** are in en, hi, es, fr, de, ar, bn, with Latin digits in Bengali (`intlLocale`, ED-106). The new dialog
  works right-to-left and passes axe.
- **Migration 1100** (range 1100-1119) is expand-only: the ED-64 classifier is green and there is no `-- contract:`
  marker.
- **Numbers:** **ED-110**, **AUDIT B.153**, **LEARN lesson 28**, guide **32**. The docs say "Unreleased (in 0.8.13)"
  (`docs/VERSION.md` "## Unreleased (in 0.8.13)", `docs/guides/changelog.md` "## Unreleased, in 0.8.13",
  `docs/developers/changelog.md` "## Unreleased (in 0.8.13)").
- **Commits:** `git -c user.name=user4 -c user.email=milan@altisinfonet.in commit ...`, with **no Co-Authored-By and no
  Claude/Anthropic line**. No new npm package, and never `minimumReleaseAgeExclude`. Run Prettier on every touched
  file (CI fails on format).
- **Docker:** never touch the founder's Docker stack (project `assettracker`, ports
  3000/3001/3005/3006/5433/6432/1025/8025/9000/9001/8081). Run the API e2e on your own `docker compose -p <yours>` with
  ports outside 58440-58639 and 50050-50249, and `down -v` at the end. Run e2e files as
  `pnpm --filter @assettracker/api test:e2e <files>`.
- **Web tests:** no long `userEvent.type`. Always wait for async values. Use fake timers for the status polling.

## Review Focus

1. **Reset pressed twice** (a double click, or two console tabs). The second `POST` answers `409` with "A reset of
   this organisation is already running." Exactly one job is queued, and one `demo_reset` result row follows. Once
   the first reset finishes, a new press is accepted. A request left without a result for more than 15 minutes counts
   as failed ("The reset did not finish…") and does not block. Pinned in Task 3.
2. **A reset while the founder is signed in.** The same session cookie still answers `GET /v1/auth/me` with `200`
   afterwards, `mfa_enabled` is unchanged, and an asset id read before the reset answers `404` (not `500`)
   afterwards. Pinned in Task 2.
3. **Settings changed before a reset.** Before the reset: the status label "Deployed" renamed and "Broken" archived,
   a non-built-in role inserted, a second login and an API key added, the organisation renamed and its language and
   currency changed. After the reset: the 7 default labels by name, no non-built-in role, only the Owner's login, no
   API key, name "Axemtra Sales Demo", `en` / `USD`. A **second** reset right after succeeds with the same counts.
   Pinned in Task 2.
4. **The operator points the endpoint at the wrong organisation.** An ordinary organisation, the App Review
   organisation and an unknown id answer `409`, `409` and `404`. Nothing is queued, a refused row is audited, and the
   other organisation's counts are unchanged. The job given an unmarked id (payload tampering) refuses without
   deleting. Pinned in Task 3.
5. **Mail case and recipients.** In the demo, a mail to the Owner's address in other letter case (`FOUNDER@Example.com`
   against `founder@example.com`) is sent. A mail to a prospect address (`ceo@prospect.com`) and to a fake person
   (`asha.rao@sales-demo.example`) is `dropped`, never reaches the transport, and no log line contains either
   address. The same prospect mail from an ordinary organisation is sent. Pinned in Task 4.

---

### Task 1: The shared demo core (App Review on it, behaviour unchanged)

**Files:**
- Create: `apps/api/src/demo/demo-core.ts`, `apps/api/src/demo/demo-kind.ts`, `apps/api/src/demo/index.ts`,
  `apps/api/src/demo/demo-kind.test.ts`
- Modify: `apps/api/src/app-review/reset.ts` (uses the core; `KEEP_TABLES`, `RESET_IDENTITY_TABLES`,
  `resetReviewTenant`, `ensureReviewTenant` keep their names, signatures and results; the private `directory` and
  `seedStocktake` move to the core), `apps/api/src/app-review/policy.ts` (no change in behaviour)
- Test: `apps/api/test/demo/demo-wipe.e2e.test.ts`; `apps/api/test/app-review/app-review.e2e.test.ts` is run, not
  edited

**Interfaces — Produces:**
- `demo-kind.ts`:
  - `export const SALES_DEMO_SETTING = 'sales_demo'`;
  - `export const SALES_DEMO_OWNER_SETTING = 'sales_demo_owner'` (the Owner's `user_account.id`, set by the CLI);
  - `export type DemoKind = 'app_review' | 'sales_demo'`;
  - `export function demoKindOf(settings: unknown): DemoKind | null` (`app_review` wins if both are somehow set);
  - `export function isSalesDemoSettings(settings: unknown): boolean`;
  - `export function salesDemoOwnerOf(settings: unknown): string | null` (only a UUID string, otherwise `null`).
- `demo-core.ts`:
  - `export async function findTenantBySlug(tenancy: TenancyService, slug: string): Promise<{ tenantId: string; status: string } | null>`
  - `export async function tenantSettings(tenancy: TenancyService, tenantId: string): Promise<unknown>`
  - `export interface DemoWipePlan { keepTables: ReadonlySet<string>; identityTables: readonly string[]; keepUserId?: string | null; userScopedApp?: ReadonlyArray<readonly [table: string, column: string]>; userScopedIdentity?: readonly string[]; dropNonBuiltinRoles?: boolean; locationScopedAssignments?: boolean }`.
    `locationScopedAssignments` adds today's `delete from app.role_assignment where scope_type <> 'tenant'`.
  - `export async function wipeDemoTenant(retention: TenancyService, tenantId: string, plan: DemoWipePlan): Promise<Record<string, number>>`.
    This is the current wipe statement, extended. When `keepUserId` is set, it adds to the SAME writable-CTE
    statement: `delete from app.user_account where tenant_id = $t and id <> $keep`;
    `delete from app.<table> where tenant_id = $t and <column> <> $keep` for each `userScopedApp` pair; and
    `delete from identity.<table> where tenant_id = $t and user_id <> $keep` for each `userScopedIdentity`. With
    `dropNonBuiltinRoles` it adds `delete from app.role where tenant_id = $t and is_builtin is not true` (their
    assignments first, in the same statement). It returns the deleted counts per `schema.table`, like today.
  - `export async function tenantObjectKeysOf(retention: TenancyService, tenantId: string): Promise<string[]>` (wraps
    `tenantObjectKeys`).
  - `export async function seedStocktake(trx: Tx, tenantId: string, by: string | null): Promise<void>` (moved as is).

- [ ] **Step 1: Write the failing tests.**
  - `demo-kind.test.ts`: `demoKindOf({ sales_demo: true })` is `'sales_demo'`; `demoKindOf({ app_review: true })` is
    `'app_review'`; `demoKindOf({ sales_demo: 'true' })` and `demoKindOf(null)` are `null`;
    `salesDemoOwnerOf({ sales_demo_owner: 'x' })` is `null`.
  - `demo-wipe.e2e.test.ts` (a fixture tenant from `createTenant`, two users A and B, an asset, a custom
    `notification_preference` for B):
    - `wipeDemoTenant(retention, id, { keepTables: new Set(['tenant','company','role','role_assignment','user_account','notification_preference']), identityTables: [], keepUserId: A, userScopedApp: [['role_assignment','user_id'],['notification_preference','user_id']], userScopedIdentity: ['login_identity','credential','session'], dropNonBuiltinRoles: true })`
      leaves 0 assets, user A only, A's `login_identity` and `session` rows, no row of B in identity, and only roles
      with `is_builtin = true`;
    - the returned map has `app.asset >= 1` and `app.user_account = 1`;
    - a second tenant's counts are unchanged.
- [ ] **Step 2:** Run `pnpm --filter @assettracker/api test -- demo-kind` and
  `pnpm --filter @assettracker/api test:e2e test/demo/demo-wipe.e2e.test.ts`. Expect FAIL (the module does not
  exist).
- [ ] **Step 3:** Implement the core. Rewrite `resetReviewTenant` / `ensureReviewTenant` on `findTenantBySlug`,
  `tenantSettings`, `wipeDemoTenant(retention, id, { keepTables: KEEP_TABLES, identityTables: RESET_IDENTITY_TABLES })`
  plus `locationScopedAssignments: true`, so the statement is the same as today, and `seedStocktake`.
- [ ] **Step 4:** Run the Step 1 tests and the **unchanged** `test/app-review/app-review.e2e.test.ts`. All green.
  `git diff --stat apps/api/test/app-review` is empty.
- [ ] **Step 5:** Commit `refactor(app-review): the demo wipe as a shared core, App Review unchanged (ED-110)`.

### Task 2: The sales demo organisation, its reset and `demo:sales-tenant`

**Files:**
- Create: `apps/api/src/sales-demo/reset.ts`, `apps/api/src/sales-demo/status-labels.ts`,
  `apps/api/src/sales-demo/index.ts`, `apps/api/src/sales-demo/status-labels.test.ts`
- Modify: `apps/api/src/cli/main.ts` (USAGE entry and `case 'demo:sales-tenant'`, modelled on
  `case 'demo:review-tenant'`), `apps/api/src/app-review/reset.ts` (`ensureReviewTenant` refuses a slug marked
  `sales_demo` with its own sentence; App Review's own outcomes stay the same)
- Test: `apps/api/test/sales-demo/sales-demo.e2e.test.ts`

**Interfaces — Consumes:** everything Task 1 produces.

**Interfaces — Produces (`sales-demo/reset.ts`, re-exported by `index.ts`):**
- Constants:
  - `DEFAULT_SALES_SLUG = 'sales-demo'`, `SALES_ORGANISATION_NAME = 'Axemtra Sales Demo'`,
    `SALES_OWNER_NAME = 'Demo Owner'`, `SALES_OWNER_ROLE = 'tenant_admin'`.
  - `SALES_KEEP_TABLES: ReadonlySet<string>`: `tenant`, `company`, `role`, `role_assignment`, `user_account`,
    `notification_preference`, `plan_usage`, `tenant_onboarding`, `daily_job_run`, `mail_outbox`, `support_grant`,
    `support_session`, `push_device`. Unlike App Review, `status_label`, `label_template` and `notification_rule` are
    NOT kept: they are deleted and written again.
  - `SALES_RESET_IDENTITY_TABLES = ['api_key_lookup','invitation_token','password_reset_token','account_deletion','receipt_token'] as const`
    (all rows).
  - `SALES_USER_IDENTITY_TABLES = ['login_identity','credential','session','mfa_factor','mfa_recovery_code','mfa_challenge','mobile_auth_code','external_identity'] as const`
    (every user but the Owner).
  - `SALES_USER_APP_TABLES = [['role_assignment','user_id'],['notification_preference','user_id'],['push_device','user_id'],['support_grant','granted_by']] as const`.
    If a foreign key of another kept table blocks the delete of a user, add that pair here. The test of Review Focus
    3 is what proves the list is complete.
- `status-labels.ts`: `export const DEFAULT_STATUS_LABELS: ReadonlyArray<{ name: string; state_type: string; color: string; position: number; is_default: boolean }>`.
  It holds the 7 rows of `app.provision_tenant` (migration 0380), from "Ready to deploy" (`deployable`, `#2e7d32`,
  10, default) to "Lost or stolen" (`lost`, `#6a1b9a`, 70).
- `export class SalesDemoRefusedError extends Error`.
- `export interface SalesDemoDeps { tenancy: TenancyService; retention: TenancyService; identity: IdentityDb; storage?: StorageAdapter | null; secretBox?: SecretBox; beforeRefill?: (attempt: number) => Promise<void> }`.
  `beforeRefill` is a test seam only.
- `export interface SalesResetResult { tenantId: string; slug: string; deleted: Record<string, number>; written: DemoWritten; attempts: number }`.
- `export interface DemoWritten { records: number; assets: number; people: number; locations: number; loans: number; licences: number }`.
  `loans` counts `app.assignment` rows and `records` is the sum of the five.
- `export async function resetSalesDemoTenant(deps: SalesDemoDeps, target: { tenantId: string } | { slug: string }): Promise<SalesResetResult>`
- `export async function ensureSalesTenant(deps: SalesDemoDeps & { hashPassword: (p: string) => Promise<string> }, input: { slug: string; email?: string; newPassword?: boolean; reset?: boolean }): Promise<SalesResetResult & { created: boolean; password: string | null; ownerEmail: string }>`
- `export function generateSalesOwnerPassword(): string` returns `Demo-` followed by 20 base64url characters.

**The reset, in order (inside `resetSalesDemoTenant`):**
1. Find the organisation and read its settings (runtime role). Refuse with `SalesDemoRefusedError` when it is
   unknown, not marked `sales_demo`, marked `app_review` too, or has no `sales_demo_owner`.
2. Collect the stored-file keys (retention).
3. Wipe in ONE statement: `wipeDemoTenant(retention, id, { keepTables: SALES_KEEP_TABLES, identityTables: SALES_RESET_IDENTITY_TABLES, keepUserId: owner, userScopedApp: SALES_USER_APP_TABLES, userScopedIdentity: SALES_USER_IDENTITY_TABLES, dropNonBuiltinRoles: true, locationScopedAssignments: true })`.
4. Delete the collected files only now, so a failed wipe leaves rows that still have their files.
5. Refill in ONE runtime tenant transaction (`maxWaitMs: 30_000, timeoutMs: 10 * 60_000`):
   - `app.tenant`: name `SALES_ORGANISATION_NAME`, settings exactly
     `{ sales_demo: true, sales_demo_owner: <owner id> }`, `base_currency 'USD'`, `language 'en'`,
     `locale 'en-US'`, `time_zone 'UTC'`, `country 'US'`, and the first day of the week and financial year start of
     `organisationDefaults('US')` (from `@assettracker/schemas`). There is no per-organisation branding to restore:
     branding is an operator setting (ED-101).
   - The default company: name `SALES_ORGANISATION_NAME`, `code null`, `archived_at null`.
   - The Owner: `status 'active'`, `archived_at null`, and exactly one tenant-scope `tenant_admin` assignment.
     `mfa_enabled` is untouched.
   - Insert `DEFAULT_STATUS_LABELS`, then `ensureDefaultCategories`, `app.seed_label_templates`, `seedTenantData(trx,
     null, id, { name: SALES_ORGANISATION_NAME, slug, domain: 'sales-demo.example', plan: 'pro' }, secretBox,
     { logins: false, webhooks: false })`, `seedStocktake` and the counts for `DemoWritten`.
6. **When the refill throws,** retry it in a fresh transaction, at most **3 attempts** in all. Each attempt starts
   from the same wiped state. After the third failure, throw the last error. See ED-110: one transaction cannot span
   two roles, so this is how the plan keeps "a failed refill never leaves the demo half-filled".
7. On the sign-in pool: the Owner's `login_identity` `active`, and the credential's `failed_attempts 0`,
   `locked_until null`. Sessions and factors are untouched.

**`ensureSalesTenant` and the CLI:**
- **Refusals:**
  - an existing slug not marked `sales_demo` is refused: "The organisation {slug} exists and is not the sales demo
    organisation: nothing was changed.";
  - a slug marked `app_review` is refused: "… is the App Review demo organisation: nothing was changed.";
  - creating without `--email` is refused: "--email is needed the first time: use an address you read (the demo
    sends mail only to it).".
- **On creation:** `bootstrapTenant` (USD, US, UTC, `offerSetupGuide: false`) and the mark with the Owner's id. The
  Owner is active, holds `tenant_admin`, has a `login_identity` and a password (`must_change false`). The plan row is
  written as in Global Constraints. Then a reset runs.
- **On an existing organisation with a different `--email`:** the ONE Owner's `user_account.email` and
  `login_identity.email_lower` change. No second login is added.
- **`--new-password`:** sets a new password and ends the Owner's sessions and phone pushes, as App Review does. It
  keeps two-step sign-in.
- **CLI output:** the JSON summary without the password, then `owner:` and the `password:` line once, with "Shown
  ONCE. Turn on two-step sign-in for this login now (Account > Security)." Exit `1` with `refused: <sentence>` on
  `SalesDemoRefusedError`.

- [ ] **Step 1: Write the failing tests.**
  - `status-labels.test.ts`: `DEFAULT_STATUS_LABELS` has 7 names in the order of `STATUS_WEIGHTS` in
    `seed/seed.ts`, and exactly one row has `is_default`.
  - `sales-demo.e2e.test.ts` (setup like `app-review.e2e.test.ts`; `email = 'Founder@Example.com'`):
    - Creation: `created: true`; the password matches `/^Demo-[A-Za-z0-9_-]{20}$/`; settings equal
      `{ sales_demo: true, sales_demo_owner: <id> }`; the plan is `pro`; there is exactly 1 user and they hold
      `tenant_admin`; `assets 200` and `stocktakes 1`; the status labels equal `DEFAULT_STATUS_LABELS` by name and
      position, and match a fresh `createTenant` organisation's labels.
    - Owner sign-in: the Owner signs in with the password, enrols TOTP, and the reset keeps the factor
      (`mfa_enabled` still true; the next sign-in asks for the second step).
    - **Review Focus 2:** sign in and keep the cookie; read one asset id; reset. `GET /v1/auth/me` with the same
      cookie answers `200`, and `GET /v1/assets/<old id>` answers `404`.
    - **Review Focus 3:** rename "Deployed" to "In use" and archive "Broken" through the API. Insert
      `app.role (is_builtin false, key 'custom_x')` with owner SQL. Add a second login through the users API and an
      API key, and change the organisation name, language `de` and currency `EUR` through `/v1/settings/organisation`.
      Reset, then assert the result above. A second `resetSalesDemoTenant` succeeds with the same `written`.
    - Refill failure: with `beforeRefill: (n) => n === 1 ? Promise.reject(new Error('boom')) : Promise.resolve()`,
      the result has `attempts: 2` and `written.assets: 200`.
    - Refusals: `resetSalesDemoTenant(deps, { slug: <ordinary tenant> })` and an App Review slug reject with
      `SalesDemoRefusedError`, and their counts are unchanged. `ensureReviewTenant` on the sales slug rejects with
      `ReviewTenantRefusedError`. Creation without `email` is refused.
    - `--new-password` equivalent: the old session gets `401`, and the factor is kept.
- [ ] **Step 2:** Run `pnpm --filter @assettracker/api test:e2e test/sales-demo/sales-demo.e2e.test.ts`. Expect FAIL.
- [ ] **Step 3:** Implement `status-labels.ts`, `reset.ts` and the CLI command (`--slug` defaults to
  `process.env.SALES_DEMO_TENANT_SLUG ?? DEFAULT_SALES_SLUG`; it uses `DATABASE_URL`, `IDENTITY_DATABASE_URL`,
  `RETENTION_DATABASE_URL`, `MASTER_KEY` / `MASTER_KEY_FILE` and the file storage, like `demo:review-tenant`).
- [ ] **Step 4:** Run the Step 2 file, `test/app-review/app-review.e2e.test.ts`, `test/demo/demo-wipe.e2e.test.ts`
  and `pnpm --filter @assettracker/api typecheck lint test`. All green.
- [ ] **Step 5:** Commit `feat(demo): the sales demo organisation, its reset and demo:sales-tenant (ED-110)`.

### Task 3: Migration 1100, the reset job and the operator endpoints

**Files:**
- Create:
  - `apps/api/migrations/1100_sales_demo.sql`
  - `apps/api/src/sales-demo/reset-job.ts`, `apps/api/src/sales-demo/sales-demo.module.ts`
  - `apps/api/src/operator/operator-demo-reset.service.ts`
  - `apps/api/test/sales-demo/demo-reset-operator.e2e.test.ts`
- Modify:
  - `apps/api/prisma/schema.prisma` (by `db:pull` only)
  - `apps/api/src/jobs/catalogue.ts` (queue, and `policy?: 'standard' | 'stately'` on `QueueDefinition`)
  - `apps/api/src/db/provision-jobs.ts` (`queueOptions` uses `def.policy ?? 'standard'`)
  - `apps/api/src/app.module.ts` (`SalesDemoModule` next to `AppReviewModule`)
  - `apps/api/src/operator/operator-actions.ts` (two actions)
  - `apps/api/src/operator/operator.controller.ts`, `apps/api/src/operator/operator.module.ts`
  - `apps/api/src/operator/operator-organisations.service.ts` (`Snapshot.demoKind`, `count()` reads
    `tenant.settings`, `saveOverview` writes `demo_kind`, `dto()` adds `demo`; the class comment adds the demo kind
    to what leaves an organisation)
  - `docs/engineering/tools/gen.mjs` → regenerate `docs/engineering/openapi.yaml` and
    `packages/api-client/src/generated/schema.ts`
  - `apps/api/test/isolation/route-replay.e2e.test.ts` (the two routes)
  - the operator audit label test's fixtures in `apps/web` (`operator-audit-labels.test.ts`; the labels themselves
    come in Task 5)

**Interfaces — Consumes:** `resetSalesDemoTenant`, `SalesDemoRefusedError`, `DemoWritten` (Task 2); `demoKindOf`,
`isSalesDemoSettings`, `tenantSettings` (Task 1).

**Interfaces — Produces:**
- **Migration 1100:**
  - `alter table identity.tenant_overview add column demo_kind text check (demo_kind in ('sales_demo','app_review'))`.
    The table-level grants already cover the new column.
  - `app.mail_outbox` status check widened to `('queued','sent','dropped')` (drop and re-add).
  - Header comment in the style of `1080_receiver_confirmation.sql`, ending "Expand-only (ED-64) ... Migration range
    1100-1119 belongs to this change".
- **Queue** `'sales_demo.reset'`: `tenantScoped false`, `priorityClass 'interactive'`, `runsIn 'scheduler'`,
  `retryLimit 0`, `retryDelay 60`, `expireInSeconds 15 * MINUTE`, `policy 'stately'`. The payload is ids only:
  `{ organisationId, requestId, operatorId }`. It is queued with `singletonKey: organisationId`.
- `reset-job.ts`: `export const SALES_DEMO_RESET_JOB = 'sales_demo.reset'`;
  `export const DEMO_RESET_STALE_SECONDS = 15 * 60`;
  `export async function runSalesDemoReset(deps: SalesDemoDeps, payload: { organisationId: string; requestId: string; operatorId: string | null }): Promise<{ outcome: 'succeeded' | 'failed'; written?: DemoWritten; reason?: string }>`.
  It never throws. It writes ONE `identity.operator_audit` row through the retention pool:
  `action 'operator.organisation.demo_reset'`, `outcome` `succeeded` or `failed`, `operator_id`, `tenant_id`, and
  `detail` holding `{ request_id, written, deleted_total, attempts }` on success or `{ request_id, reason }` on
  failure. A `SalesDemoRefusedError` gives its sentence as the reason. Any other error gives the reason "The reset
  failed: <error class>. Press Reset demo data again." and logs the error without data. `SalesDemoModule` registers
  it with `registerSystem`, with short-lived retention and identity pools as in `AppReviewModule`. Without
  `RETENTION_DATABASE_URL` the reason is "The scheduler has no RETENTION_DATABASE_URL: nothing was reset."
- `OPERATOR_ACTIONS` gains `'operator.organisation.demo_reset_requested'` (written by the API) and
  `'operator.organisation.demo_reset'` (written by the job).
- `OperatorDemoResetService`:
  - `request(tenantId, operator, client): Promise<OperatorDemoResetDto>` runs in ONE operator transaction:
    1. `pg_advisory_xact_lock(hashtextextended('sales_demo.reset:' || tenantId, 0))`.
    2. `404` when there is no directory row.
    3. `409 conflict` when the settings, read through `tenantSettings` on the runtime pool (a fixed read, like the
       counts), are not `sales_demo`: "{slug} is not the sales demo organisation: nothing was reset." The refusal is
       audited `demo_reset_requested` with `outcome failed`.
    4. `409 conflict` while a request has no result and is younger than `DEMO_RESET_STALE_SECONDS`: "A reset of this
       organisation is already running."
    5. Insert the `demo_reset_requested` row, then `jobs.enqueue(SALES_DEMO_RESET_JOB, ...)`. When the enqueue
       throws or returns `null`, the transaction rolls back and the endpoint answers `409` with the same "already
       running" sentence.
  - `status(tenantId): Promise<OperatorDemoResetDto>` reads the newest request row and the result row whose
    `detail->>'request_id'` equals it.
  - `export interface OperatorDemoResetDto { state: 'none' | 'running' | 'succeeded' | 'failed'; requested_at: string | null; finished_at: string | null; written: DemoWritten | null; reason: string | null }`.
    A request older than `DEMO_RESET_STALE_SECONDS` without a result is `failed` with "The reset did not finish (is
    the scheduler running?). Press Reset demo data again."
- **Routes**, all `@OperatorOnly()`, `@NoStore()` on the GET, with `organisationIdParam`:
  - `POST /v1/operator/organisations/:id/demo-reset` → `@HttpCode(202)`, body `OperatorDemoReset`
    (`state: 'running'`);
  - `GET /v1/operator/organisations/:id/demo-reset` → `200`.
- **Contract:**
  - `S_.OperatorDemoReset`, with `written` as an `OperatorDemoWritten` object or null.
  - Operation ids `requestOperatorDemoReset` and `getOperatorDemoReset`. The POST's problems are 401, 403 (CSRF), 404,
    and 409 (`conflict`: not the sales demo organisation, or a reset already running).
  - `OperatorOrganisation.demo` (enum `sales_demo`, `app_review`, or null, read-only).
  - `OperatorAuditEvent.action` gains the two actions.
  - The descriptions say the reset runs in the scheduler and that the GET returns how many records it wrote.

- [ ] **Step 1: Failing e2e** (`demo-reset-operator.e2e.test.ts`: `signedInOperator` from `test/billing/support.ts`,
  the sales organisation from `ensureSalesTenant`, an ordinary one from `createTenant`, the App Review one from
  `ensureReviewTenant`; jobs read from the test `LintingJobQueue` and run with `runSalesDemoReset`):
  - The POST answers `202` with `state: 'running'` and exactly one job `sales_demo.reset` with ids-only payload. The
    GET says `running`. After `runSalesDemoReset`, the GET says `succeeded` with `written.assets: 200`, a
    `finished_at`, and two audit rows (requested and result) holding the operator id and the tenant id.
  - **Review Focus 1:** two POSTs at once (`Promise.all`): one `202` and one `409` with "A reset of this organisation
    is already running.", one job queued. After the job, a third POST is `202`. A request row backdated 16 minutes
    with owner SQL reads as `failed` and allows a new POST.
  - **Review Focus 4:** the ordinary organisation and the App Review organisation answer `409`, and a random UUID
    answers `404`. No job is queued, a `demo_reset_requested` row with `outcome failed` is written, and the ordinary
    organisation's counts are unchanged. `runSalesDemoReset` with the ordinary organisation's id returns `failed`
    with the not-marked reason, and its counts are unchanged.
  - A tenant session cookie on both routes answers `401`, and a POST without `X-CSRF-Token` answers `403`.
  - `GET /v1/operator/organisations` shows `demo: 'sales_demo'` on the sales organisation (after the overview
    refresh), `'app_review'` on the App Review one, and `null` on the ordinary one.
  - `auditRoles` reports no violation, and `contractViolations()` is empty.
- [ ] **Step 2:** Run `pnpm --filter @assettracker/api test:e2e test/sales-demo/demo-reset-operator.e2e.test.ts`.
  Expect FAIL.
- [ ] **Step 3:** Write the migration. Migrate your own database and run `db:pull`: `git diff` of `schema.prisma` shows
  only `demo_kind`. Running `node apps/api/scripts/migration-classifier.mjs` gives expand. Implement the queue, job,
  module, service, routes and overview field. Regenerate the contract (`node docs/engineering/tools/gen.mjs
  docs/engineering/openapi.yaml`, Redocly lint, `pnpm --filter @axemtra/api-client generate`).
- [ ] **Step 4:** Run the Step 1 file, `test/operator/*.e2e.test.ts`, `test/isolation/route-replay.e2e.test.ts`,
  `test/auth/route-rules.test.ts`, `src/operator/operator-actions.test.ts`, `src/jobs/jobs.test.ts`,
  `test/app-review/app-review.e2e.test.ts` and `test/billing/scheduler-role.e2e.test.ts`. All green.
  `node docs/engineering/tools/gen-api-md.mjs --check` and `gen-dev-docs.mjs --check` pass after regenerating.
- [ ] **Step 5:** Commit `feat(operator): reset the sales demo from the console, run by the scheduler (migration 1100, ED-110)`.

### Task 4: Safety inside the demo (refusals and the mail rule)

**Files:**
- Create: `apps/api/src/sales-demo/policy.ts`, `apps/api/src/sales-demo/mail-rule.ts`,
  `apps/api/src/sales-demo/mail-rule.test.ts`, `apps/api/test/sales-demo/sales-demo-safety.e2e.test.ts`
- Modify: `apps/api/src/billing/plan.service.ts` (`checkout`, `confirm`, `cancelSubscription`, `approveRenewal`),
  `apps/api/src/auth/account-deletion.service.ts` (`request`), `apps/api/src/signup/signup.controller.ts` (`step`,
  `create`, `join`, next to the App Review checks), `apps/api/src/mail/mail-job.ts`, `apps/api/src/sales-demo/index.ts`

**Interfaces — Consumes:** `isSalesDemoSettings`, `salesDemoOwnerOf` (Task 1); the `dropped` status (Task 3,
migration 1100).

**Interfaces — Produces:**
- `policy.ts`:
  - `export async function isSalesDemoTenant(trx: Tx, tenantId: string): Promise<boolean>`
  - `export async function salesDemoOwnerEmail(trx: Tx): Promise<string | null>` returns the Owner's
    `user_account.email` within the current tenant transaction, or `null` when the organisation is not the sales
    demo.
  - `export class SalesDemoPolicy { constructor(tenancy: TenancyService); assertAllowed(auth: AuthContext, action: 'payments' | 'new-organisation' | 'account-deletion'): Promise<void> }`
    throws `problem.forbidden` with these sentences:
    - `payments`: "This is the demo organisation; payments are switched off.";
    - `new-organisation`: "The demo organisation's account cannot create or join another organisation: a reset
      could not undo it.";
    - `account-deletion`: "Your account cannot be deleted in the demo organisation: a reset could not bring it
      back.".
- `mail-rule.ts`: `export function salesDemoAllows(to: string, ownerEmail: string | null): boolean` returns `false`
  when `ownerEmail` is `null`, otherwise compares `trim().toLowerCase()` of both.
- `mail-job.ts`: after decrypting and before `transport.deliver`, when `isSalesDemoTenant(ctx.tx, ctx.tenantId)` is
  true and `!salesDemoAllows(stored.to, await salesDemoOwnerEmail(ctx.tx))`, it sets
  `status = 'dropped', message_enc = null`, logs `{ mail_id, template }` with "mail dropped (sales demo
  organisation)" and returns. Ordinary organisations take the existing path unchanged.
- **Out of scope:** the operator console's own Cancel organisation stays available, so the operator can retire the
  demo (ED-110). Control-plane mails (`ControlPlaneMailer`) go only to operators and to payers, and payments are
  refused.

- [ ] **Step 1: Write the failing tests.**
  - `mail-rule.test.ts`: `salesDemoAllows('FOUNDER@Example.com ', 'founder@example.com')` is `true`;
    `salesDemoAllows('ceo@prospect.com', 'founder@example.com')` is `false`; `salesDemoAllows('a@b.c', null)` is
    `false`.
  - `sales-demo-safety.e2e.test.ts` (the Owner signed in on the web):
    - `POST /v1/plan/checkout`, `/v1/plan/checkout/confirm`, `/v1/plan/subscription/cancel` and
      `/v1/plan/subscription/approve-renewal` answer `403` with the payments sentence, while `GET /v1/plan` answers
      `200`;
    - `POST /v1/auth/me/deletion` answers `403` with the deletion sentence (before any password attempt is counted);
    - `GET` / `POST /v1/auth/new-organisation` and `POST .../join` answer `403` with the new-organisation sentence;
    - an ordinary organisation's Administrator gets the old answers on the same calls;
    - after `PUT /v1/settings/organisation` and `PUT /v1/settings/custody`, `settings.sales_demo` is still `true`.
  - **Review Focus 5** (a recording `MailTransport` as in `test/operator/organisation-lifecycle.e2e.test.ts`, and a
    log capture): with the Owner's address `founder@example.com`, three mails are queued in the demo through
    `MailSender.send` and the mail job is run:
    - the mail to `FOUNDER@Example.com` is delivered (`status 'sent'`);
    - the mails to `ceo@prospect.com` and `asha.rao@sales-demo.example` are `dropped` with `message_enc null`, and
      the transport never saw them;
    - no captured log line contains `prospect.com` or `asha.rao`;
    - an invitation of a new user through the users API in the demo is `dropped` as well;
    - in an ordinary organisation the mail to `ceo@prospect.com` is delivered.
- [ ] **Step 2:** Run `pnpm --filter @assettracker/api test -- mail-rule` and
  `pnpm --filter @assettracker/api test:e2e test/sales-demo/sales-demo-safety.e2e.test.ts`. Expect FAIL.
- [ ] **Step 3:** Implement, then add the `403` sentences to the problems of the four plan operations, the account
  deletion and the new-organisation operations in `gen.mjs`, and regenerate.
- [ ] **Step 4:** Run the Step 2 tests, `test/billing/plans.e2e.test.ts`, `test/billing/payments.e2e.test.ts`,
  `test/auth/*deletion*.e2e.test.ts`, the signup e2e files, `test/app-review/app-review.e2e.test.ts` and the mail
  tests in `src/mail`. All green.
- [ ] **Step 5:** Commit `feat(demo): no payments, no irreversible actions and mail only to the Owner in the sales demo (ED-110)`.

### Task 5: The operator console (Demo badge, Reset demo data)

**Files:**
- Create: `apps/web/src/app/operator/demo-reset-dialog.tsx`, `apps/web/src/app/operator/demo-reset-dialog.test.tsx`
- Modify:
  - `apps/web/src/app/operator/organisations-screen.tsx` (the badge in the name cell next to the lifecycle badges;
    a row-menu item **Reset demo data** shown only when `row.demo === 'sales_demo'`; it opens the dialog. The
    screen has no detail dialog: the row menu is where every organisation action lives)
  - `apps/web/src/app/operator/organisations-screen.test.tsx`
  - `apps/web/src/lib/operator/api.ts`
  - `apps/web/src/mocks/operator-state.ts` (a mock organisation "Axemtra Sales Demo" with `demo: 'sales_demo'`,
    and the reset state)
  - `apps/web/src/mocks/operator-handlers.ts`, `apps/web/src/mocks/operator-handlers.test.ts`
  - the operator audit labels for the two new actions
  - `apps/web/src/i18n/messages/operator.ts` and `apps/web/src/i18n/locales/{hi,es,fr,de,ar,bn}.json`
  - `apps/web/e2e/operator.spec.ts`

**Interfaces — Consumes:** the Task 3 contract (generated `components['schemas']['OperatorDemoReset']`,
`OperatorOrganisation['demo']`).

**Interfaces — Produces:**
- `operatorApi.requestDemoReset(id: string): Promise<OperatorDemoReset>` and
  `operatorApi.demoResetStatus(id: string, signal?: AbortSignal): Promise<OperatorDemoReset>`.
- `DemoResetDialog({ organisation, open, onOpenChange }: { organisation: OperatorOrganisation; open: boolean; onOpenChange: (open: boolean) => void })`
  has these states:
  - on open it reads the status, so a reset started in another tab shows "Resetting…";
  - **confirm:** the sentence from Global Constraints with `{name}`, plus the last result when there is one;
  - **running:** "Resetting…", polling `demoResetStatus` every **2 s**, with the button disabled;
  - **succeeded:** "Done: demo data reset" and the time (`formatDateTime`), plus "{records} records written";
  - **failed:** "Failed" and the API's `reason`, with the button enabled again.

  A `409` on the POST shows the problem's `detail`. The live region (`role="status"`) announces each change.
- Message keys under `operator.organisations.demo.*`: `badge`, `resetItem`, `title`, `confirm`, `confirmButton`,
  `running`, `done`, `doneAt`, `records`, `failed`, `lastResult`. The audit labels are
  `operator.audit.actions['operator.organisation.demo_reset_requested']` and
  `operator.audit.actions['operator.organisation.demo_reset']`, following the existing key pattern.
- **Mock behaviour:** the POST answers `202` running. The first GET after it answers running, and the next one
  answers succeeded with `written.records` 1240 and `assets` 200. A POST while running answers `409` with the API's
  sentence. A POST for another organisation answers `409` with the not-marked sentence.

- [ ] **Step 1: Write the failing tests.**
  - `organisations-screen.test.tsx`: the badge **Demo** shows only on "Axemtra Sales Demo", and the row menu of
    "Initech Labs" has no **Reset demo data**.
  - `demo-reset-dialog.test.tsx` (MSW, fake timers): the confirmation text equals the exact sentence with "Axemtra
    Sales Demo". Confirming sends one POST, and a second click while running sends nothing. "Resetting…" is shown,
    then "Done: demo data reset" after advancing 2 s. A `409` shows "A reset of this organisation is already
    running.". A failed status shows "Failed" and the reason. In Bengali, the time has no character in `[০-৯]`.
  - `operator-handlers.test.ts`: the mock answers 202, then running, then succeeded, and 409 while running.
  - `operator.spec.ts`: sign in, open the menu of "Axemtra Sales Demo", **Reset demo data**, confirm, and see "Done:
    demo data reset". Add axe for the open dialog in English and Arabic (`dir="rtl"`).
- [ ] **Step 2:** Run `pnpm --filter @assettracker/web test -- demo-reset organisations-screen operator-handlers`.
  Expect FAIL.
- [ ] **Step 3:** Implement. Add the English keys first, then the six locale files (Latin digits in Bengali).
- [ ] **Step 4:** `pnpm --filter @assettracker/web typecheck lint test` is green, `node scripts/ci/i18n-check.mjs --set
  web`, `node scripts/ci/rtl-check.mjs --set web` and `node scripts/ci/ui-api-parity.mjs` pass, and
  `pnpm --filter @assettracker/web test:e2e` for `operator` is green.
- [ ] **Step 5:** Commit `feat(web): Demo badge and Reset demo data in the operator console (ED-110)`.

### Task 6: Docs

**Files:**
- `docs/engineering/decisions.md` (ED-110)
- new runbook `docs/engineering/runbooks/sales-demo.md` and its row in `docs/engineering/runbooks/README.md`
- new guide `docs/guides/32-sales-demo-organisation.md` (for the operator) and its row in `docs/guides/README.md`
- `docs/engineering/database-roles.md` (the `app_retention` row: `demo:sales-tenant` and `sales_demo.reset`)
- `docs/engineering/developer-guide.md` (the CLI list and the commands that touch files)
- `docs/LEARN.md` (lesson 28)
- `docs/VERSION.md`, `docs/guides/changelog.md`, `docs/developers/changelog.md`
- `docs/API.md` (the prose around the generated table)
- `docs/STATUS.md`, `docs/FEATURES.md`, `docs/AUDIT.md` (B.153), `docs/FOUNDER-TODO.md`

- [ ] **Step 1: ED-110** records the rulings:
  - the shared core and App Review unchanged;
  - the keep lists, including that the Owner keeps two-step sign-in and federated links, and that every other login,
    API key and invitation is deleted;
  - the restored settings (exact values) and why status labels are deleted and written again;
  - **the atomicity ruling:** the wipe (retention role) and the refill (runtime role) cannot share one transaction,
    because each role is "member of nothing" under the role audit (ED-62) and the server runs without prepared
    transactions. The refill is one all-or-nothing transaction, retried up to 3 times from the same wiped state, and
    files are deleted only after the wipe commits. A failure that survives the retries is shown as Failed, and the
    next press repairs it;
  - the job runs in the scheduler, the API answers `202`, and the status lives in the two operator audit rows;
  - concurrency: the advisory lock, the "already running" `409`, the stately queue and the 15-minute staleness;
  - `tenant_overview.demo_kind`, a copy of the mark for the badge that is never used to authorise;
  - the mail rule and the `dropped` state;
  - the refusals, and that the operator's Cancel stays;
  - `--email` required at creation, and a later `--email` changes the one login.
- [ ] **Step 2: Runbook and guide.**
  - The runbook covers creating the demo on the live server (the exact Coolify Terminal command
    `node dist/cli/main.js demo:sales-tenant --email <your address>`, the one-time password, turning on two-step
    sign-in), resetting from the console or with `--reset`, a new password, what Failed means and what to do, and how
    to retire the demo (operator Cancel).
  - Guide 32 covers the same for the operator in plain words: what the demo holds, what a reset keeps, what is
    switched off and why, mail only to your address.
  - LEARN lesson 28, "Seed data and resettable demo environments": deterministic generators, dates relative to the
    reset, keep lists versus delete lists, why a reset must restore settings and not just data, and why the reset
    runs in a background job.
- [ ] **Step 3: Changelogs and status docs.**
  - The changelogs and VERSION get the new operator endpoints, the badge and button, and the CLI command.
  - STATUS and FEATURES get the sales demo organisation.
  - AUDIT B.153 covers the new destructive operator action: the mark checked by the API and again by the job, the
    lock, retention only in the scheduler, the audit rows, no address in logs, mail confined to the Owner, the Owner's
    login no weaker than a normal one.
  - FOUNDER-TODO: "create the sales demo on app.axemtra.com and turn on two-step sign-in".
- [ ] **Step 4:** `node docs/engineering/tools/gen-api-md.mjs --check` and `gen-dev-docs.mjs --check` pass, every link
  in the new guide and runbook resolves, and Prettier has run on the touched Markdown.
- [ ] **Step 5:** Commit `docs: the sales demo organisation in the guides, runbook, changelogs, ED-110, B.153, lesson 28`.

---

## Self-review

- **Spec coverage:**
  - one organisation, same generator, relative dates, Owner login (Task 2);
  - reset button, confirmation, Done with the time, Failed with the reason, Demo badge (Tasks 3 and 5);
  - no automatic reset (no schedule entry in Task 3; `scheduler.ts` is not touched);
  - refused unless marked, also by the job (Tasks 2 and 3);
  - operator-only with an audit row holding the operator, the organisation and the counts (Task 3);
  - the demo login no weaker than a normal one, with two-step sign-in kept (Task 2);
  - the retention, runtime and identity split (Tasks 1 and 2);
  - Pro through the plan table, no new package, 7 languages (Tasks 2 and 5);
  - CLI flags and refusals both ways (Task 2);
  - keep lists, settings restored, atomicity (Task 2, ruling in ED-110);
  - `202`, `409` and the counts read back with `200` (Task 3);
  - two resets at once (Task 3);
  - payments refused, irreversible actions refused, mail only to the Owner, no live integrations (Tasks 2 and 4);
  - docs (Task 6).
- **Types:** `DemoWipePlan`, `wipeDemoTenant`, `findTenantBySlug`, `tenantSettings`, `seedStocktake`, `demoKindOf`,
  `isSalesDemoSettings`, `salesDemoOwnerOf`, `SalesDemoDeps`, `SalesResetResult`, `DemoWritten`,
  `resetSalesDemoTenant`, `ensureSalesTenant`, `SalesDemoRefusedError`, `SALES_DEMO_RESET_JOB`, `runSalesDemoReset`,
  `DEMO_RESET_STALE_SECONDS`, `OperatorDemoResetDto` / schema `OperatorDemoReset`, `SalesDemoPolicy`,
  `salesDemoAllows` and `salesDemoOwnerEmail` are each defined once and used with the same names later.
- **Review Focus:** 2 and 3 are tested in Task 2, 1 and 4 in Task 3, and 5 in Task 4.
