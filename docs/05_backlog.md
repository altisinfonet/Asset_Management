# 05 - Build Backlog (Milestones M1-M6)

Status: DRAFT for founder review. Date: 2026-11-17 (milestones re-planned 2026-12-02: Cloud first, plan decision 29; section 5). Written by the product/engineering lead for a team of one human founder (developer) plus Claude (AI engineer and designer orchestrating sub-agents).
Inputs: `docs/02_product_plan.md` (sections 4, 5, 6, 7, 6.15, 12), `docs/03_system_architecture.md` (sections 4, 5, 6, 7.3, 8), `docs/validation/spike_rls_pgbouncer.md`.

**Authoritative milestone definition (supersedes the plan's single "MVP" bucket for scheduling purposes; order re-planned 2026-12-02 by the founder: Cloud first, plan decision 29, story mapping in section 5):**

| Milestone | Scope in one line |
|---|---|
| M1 | Monorepo + tenancy/RLS + auth (email/password + MFA-ready) + asset registry (assets, categories, manufacturers, models, custom fields, status labels) + web admin; runs locally via Docker Compose |
| M2 | Locations, users/people, check-out/check-in/transfer, history, QR/Code128 labels (PDF sheets), CSV import with dry run, Google Admin ChromeOS CSV template, accessories/consumables, loaner pool, repair log |
| M3 | Expo mobile app (scan, check-out/in, stocktake, photos), online-first with retry queue |
| M4 | **Cloud beta**: our hosted multi-tenant service (India region, the same image), managed Postgres with a restore drill, production configuration, monitoring and alerting to the founder's phone, operator console (create an organisation, invite its first owner, suspend), invite-based onboarding, Switch organisation on web and phone, DPDP and legal documents, the mobile app defaulting to the Cloud address: first release to real users (5-10 design partners) |
| M5 | Snipe-IT importer, reports + dashboard, webhooks, licenses (seats/expiry), audit log UI, REST API completeness + OpenAPI; shipped to the Cloud beta |
| M6 | **Cloud launch**: billing (Stripe or Razorpay), public self-serve sign-up, app-store submission and review, external pen test, hardening, quotas and support console, docs, onboarding polish, SAML/SCIM add-on |
| Self-hosted (later) | Self-hosted edition bundle (Compose, Caddy, license JWS, signed images, install/upgrade scripts and tests): **postponed, built only if customers ask** (section 7a) |

No calendar dates are attached to milestones. The plan's month markers (closed beta ~month 5, GA ~month 8) were set for a 5-6 engineer team; this backlog is sized for founder + Claude, so treat sizes (below) as the planning currency and re-baseline dates after M1 (section 13, "Re-baselining").

Contents: 1 Conventions - 2 M1 - 3 M2 - 4 M3 - 5 M4 Cloud beta - 6 M5 - 7 M6 Cloud launch - 7a Self-hosted (later, on demand) - 8 Founder-only tasks - 9 Cross-cutting - 10 Sprint 0 checklist - 11 Parked beyond M6 - 12 Open questions - 13 Re-baselining.

---

## 1. Conventions

### 1.1 Story ID format

`M<milestone>-<AREA>-<nn>`, for example `M1-TEN-02`. `S0-` prefixes Sprint 0 items, `F-nn` founder-only tasks. IDs are never reused; a dropped story is marked `DROPPED`, not renumbered.

| Area code | Meaning |
|---|---|
| REPO | Monorepo, Docker, local dev environment |
| DB | Database access layer, migrations, roles |
| TEN | Tenancy, RLS, isolation tests, control plane |
| PLAT | Platform kernel (API conventions, audit, events, jobs, crypto, mail) |
| AUTH | Identity, sessions, MFA, RBAC |
| REG | Registry domain (assets, categories, models, custom fields, statuses, vendors) |
| WEB | Next.js web admin |
| LOC / USR | Locations / people |
| LIFE | Lifecycle (check-out, check-in, transfer, history, stocktake) |
| FILE | Files and attachments |
| ACC | Accessories and consumables |
| LOAN | Loaner pool |
| MNT | Repair log / maintenance |
| TAG | Labels, codes, scan resolve |
| IMP | Importers |
| NOT | Notifications and alerts |
| MOB / SCAN / FLOW / STK | Expo app foundation / scanning / flows / stocktake |
| LIC | License system (M4) or software licenses (M5): the milestone prefix disambiguates |
| BND / REL / SHA | Self-hosted bundle / release engineering / self-hosted auth+export |
| RPT / HOOK / AUD / API / SNIPE | Reports+dashboard / webhooks / audit log / REST API / Snipe-IT importer (M5) |
| INF / TOPS / BILL / MON / SEC / SSO / MOBL / GTM / LAUNCH | M6 areas |
| CI / OPS / DOC / UX / QA | CI gates / observability / docs / founder acceptance / quality |

### 1.2 Size

Sizes are of focused AI-engineer effort including tests and verification, not calendar time. **S**: under half a day. **M**: 1-2 days. **L**: 3-5 days. Anything larger than L must be split before it is started. Rough planning weights for re-baselining: S = 0.5, M = 1.5, L = 4 working days.

### 1.3 Owner

- **Claude**: Claude implements (orchestrating sub-agents) and verifies; the founder reviews at the milestone acceptance walk-through, not per PR.
- **Founder**: only the founder can do it (accounts, money, legal, physical devices, external parties).
- **Both**: Claude implements, but the founder must supply an input, make a decision, or accept the result during the story (for example UX acceptance, sample data, device testing).

### 1.4 Priority and status

Priority uses the plan's MoSCoW: every story is **Must** unless tagged **(Should)** or **(Could)**. A Should slips before any Must (plan 5.4 cut order). Status values: `todo`, `doing`, `blocked`, `done`, `partial` (works, with a stated gap), `dropped`. M1 stories carry a `Status:` line with a one-line note (state of 2026-11-18).

### 1.5 Definition of Done (applies to every story)

A story is done only when all of these hold:

1. **Code** merged to `main` through a PR with a clear description; no TODOs left without a linked story ID.
2. **Tests**: unit tests for logic, integration tests for DB/API behaviour, and the story's acceptance criteria each covered by at least one automated test unless the criterion is explicitly marked `(manual)`.
3. **CI green** on the full required pipeline (section 9.3 gates active at that milestone), not a subset.
4. **Docs**: API changes reflected in the generated OpenAPI; user-visible behaviour in the docs/changelog; schema changes in the data model doc; new decisions as an ADR.
5. **Verified by Claude**: Claude runs the feature end to end against the Docker Compose stack (not only unit tests), and a separate review pass (a different sub-agent given the diff, not Claude's conclusion) finds no unresolved correctness or security issues.
6. **Tenant tables**: any story that adds or alters a tenant-owned table must also (a) use the `createTenantTable` helper (M1-TEN-01), (b) pass the schema lint, and (c) be covered by the cross-tenant isolation suite, both direct and through PgBouncer. A story that adds a route must be registered with the route-replay harness (foreign-ID requests return 404/403).
7. **Audit and events**: every state-changing endpoint writes an audit record and an outbox event in the same transaction as the change.
8. **Founder acceptance** for UX stories (those tagged `UX` or owned `Both` for screens): the founder has used the flow in the running stack and accepted it in the milestone acceptance story (`Mn-UX-01`). Un-accepted UX stories do not block merging but do block closing the milestone.

### 1.6 Story template used below

```
#### M1-XXX-NN - Title
Size: S|M|L - Owner: Claude|Founder|Both - Deps: story IDs - Priority: Must|(Should)|(Could)
Description.
- [ ] Acceptance criteria (checkable)
```

Milestones 3-6 use a compact form (key stories with 2-4 acceptance bullets) because their detail will change with what M1-M2 teach us.

---

## 2. Milestone M1 - Foundations: tenancy, auth, asset registry, web admin

**Goal.** Prove the riskiest assumptions first (shared-database multi-tenancy with RLS through PgBouncer; static-export web app) and deliver a usable asset registry that runs entirely on a laptop with `docker compose up`.

**Exit criteria (demoable outcome).** From a clean clone, `docker compose --profile pooling up` starts Postgres 18, PgBouncer, API, worker, web, MinIO, Mailpit and Redis and seeds two demo tenants. The founder can: (1) log in as an Owner with password plus TOTP, invite an Admin by email (captured in Mailpit) and see role-restricted navigation; (2) create a category with typed custom fields, a manufacturer, a model, status labels and a tag-numbering template; (3) create, search, filter, clone, bulk-edit and archive assets in the web UI, including 50,000 seeded assets within the performance budgets; (4) do the same through the REST API using the generated `packages/api-client`; (5) see every write in the audit log API; and (6) watch the CI isolation suite pass on PostgreSQL 16 and 18, direct and through PgBouncer, including the negative control that proves a session-level `SET` leak would be caught.

**Out of scope for M1** (deliberately): locations, people, check-out, files, imports, mobile, billing, SSO/OIDC, API keys, webhooks.

**Epics**

| Epic | Area | Stories |
|---|---|---|
| E1.1 Repo and local environment | REPO | 5 |
| E1.2 Database and migrations | DB | 2 |
| E1.3 Tenancy and isolation (never cut) | TEN | 9 |
| E1.4 Platform kernel | PLAT | 9 |
| E1.5 Identity and access | AUTH | 8 |
| E1.6 Registry domain | REG | 11 |
| E1.7 Web admin | WEB | 11 |
| E1.8 CI quality gates | CI | 5 |
| E1.9 Observability, docs, acceptance | OPS, DOC, UX | 3 |

**Suggested build order.** (1) REPO-01..04, DB-01..02, WEB-10 (static-export spike runs in week 1 in parallel); (2) TEN-01..06 plus CI-01..02 so the isolation suite exists before the first domain table; (3) PLAT-01..08, TEN-07..09; (4) AUTH-01..08; (5) REG-01..11 with WEB-01..09 alongside; (6) CI-03..05, OPS, DOC, UX-01. The isolation suite is a gate for everything after step 2.

### E1.1 Repo and local environment

#### M1-REPO-01 - Shared workspace tooling
Size: M - Owner: Claude - Deps: S0-REPO-01
Status: done - Turborepo, shared tsconfig, ESLint flat config, Prettier, Vitest; Dependabot instead of Renovate.
Sprint 0 creates the empty Turborepo + pnpm workspaces (`apps/api`, `apps/web`, `apps/mobile` placeholder, `packages/api-client`, `packages/schemas`, `packages/ui-tokens`). This story adds the shared configuration every package uses.
- [ ] One base `tsconfig` (TypeScript 6, strict, ESM), ESLint flat config and Prettier shared by all packages; `pnpm lint`, `pnpm typecheck`, `pnpm test` run through Turborepo with remote-cache-ready config.
- [ ] Node 24 LTS pinned in `.nvmrc` and `engines` (minimum 22.13); a CI check fails if a different major is used.
- [ ] Vitest configured for unit and integration projects; coverage reported, no threshold yet.
- [ ] Renovate (or Dependabot) config with major bumps of NestJS, Next.js, Expo and pg-boss set to manual.
- [ ] `pnpm install` on a clean clone and `pnpm build` succeed on Windows (Git Bash) and Linux CI.

#### M1-REPO-02 - Docker Compose dev stack
Size: L - Owner: Claude - Deps: M1-REPO-01, M1-REPO-04, M1-DB-02
Status: partial - Compose runs postgres 18, pgbouncer, migrate, api, worker, scheduler, mailpit, minio; the web dev server only with `--profile web`; no redis service (throttling lives in Postgres); roles are `app_owner` / `app_user`.
The developer Compose file from architecture 8.2 (not the self-hosted bundle).
- [ ] `docker compose up` starts `postgres:18`, `migrate` (one-shot), `api`, `worker`, `scheduler`, `web`, `minio`+`minio-init`, `mailpit`, `redis`, with health checks and correct `depends_on` (`service_completed_successfully` for migrate).
- [ ] Postgres init script creates roles `migrator` (owner) and `app` (non-owner, NOBYPASSRLS, not superuser) and extension `pg_trgm`; the PG 18 data-directory/volume layout is verified (volume survives `down`/`up`).
- [ ] API hot reload works from bind-mounted sources; web runs `next dev` on 3001 with a dev-only way to reach `/v1` (env toggle or small reverse proxy; Next.js rewrites are unavailable with `output: 'export'`).
- [ ] Only dummy credentials in the repo; real values come from an uncommitted `.env.local`.
- [ ] `docker compose down -v && docker compose up` reaches a healthy state in under 5 minutes on the founder's machine (manual).

#### M1-REPO-03 - PgBouncer `pooling` profile
Size: M - Owner: Claude - Deps: M1-REPO-02
Status: done - PgBouncer 1.26.1 is always in the api path (transaction mode); `--profile pooling run pgbouncer-check` asserts the settings and the `app_one` alias.
- [ ] Profile `pooling` runs PgBouncer 1.26.1 or later in transaction mode with `max_prepared_statements=100`, `server_reset_query` empty, and `default_pool_size` small enough (4) to force multiplexing.
- [ ] A second database alias `app_one` with `pool_size=1` exists solely for the negative-control test.
- [ ] With the profile on, `api`/`worker`/`scheduler` use the PgBouncer URL; `migrate` and pg-boss schema/maintenance use the direct URL.
- [ ] `docker compose --profile pooling up` works end to end and `SHOW POOLS` shows `pool_mode=transaction`.

#### M1-REPO-04 - Backend Dockerfile (one image, many roles)
Size: M - Owner: Claude - Deps: M1-REPO-01, M1-PLAT-01
Status: partial - One image, four roles, digest-pinned Node 24 slim, non-root, bundled npm removed (Trivy: 0 HIGH/CRITICAL with no exceptions); the read-only root filesystem is not set yet.
- [ ] Multi-stage `apps/api/Dockerfile` with stages `base` (Node 24 slim pinned by digest, non-root), `deps` (lockfile-only layer with BuildKit cache), `build`, `dev` (watch, never pushed), `runtime` (compiled output, prod deps, migrations, non-root, no secrets).
- [ ] `APP_ROLE` (`api`, `worker`, `scheduler`, `migrate`) selects behaviour; unknown role exits non-zero with a clear message.
- [ ] Runtime image builds from the monorepo root in CI with layer caching; image size and a Trivy scan result are recorded in the PR (gate comes in M1-CI-03).
- [ ] Container runs with a read-only root filesystem (writable tmp only).

#### M1-REPO-05 - Seed data and demo tenants
Size: S - Owner: Claude - Deps: M1-TEN-09, M1-REG-05
Status: done - `pnpm seed` / `SEED_DEMO_DATA=true` creates Acme and Globex with Owner (TOTP), Admin, Technician, Viewer and 50 assets each; idempotent, refuses production.
- [ ] `pnpm seed` (also run by `migrate` in dev) creates tenants "Acme" and "Globex", each with an Owner, an Admin, a Technician, a Viewer, default status labels, categories, models and 50 assets with custom fields.
- [ ] Seed is idempotent (running twice changes nothing) and refuses to run when `NODE_ENV=production`.
- [ ] Both tenants have deliberately overlapping tags/serials so uniqueness-per-tenant bugs surface immediately.

### E1.2 Database and migrations

#### M1-DB-01 - ADR and implementation: data access layer and migration tool
Size: M - Owner: Both - Deps: S0-ADR-01
Status: done - ADR 0001 accepted: Prisma 7 with the pg driver adapter over raw SQL migrations and a checksum ledger.
Architecture 8.5 leaves Kysely vs Drizzle and node-pg-migrate vs Atlas open. Decide on evidence, then implement.
- [ ] A written ADR compares the options against three requirements: per-transaction `set_config(..., true)`, no session state behind PgBouncer, SQL-first migrations that Claude can review; founder approves the choice.
- [ ] Chosen query layer wired into `tenancy` only (nothing else imports the driver); chosen migration tool runs as `migrator` with `lock_timeout`/`statement_timeout`.
- [ ] A migration can be applied, and rolled forward (expand/contract) in CI against an empty database and against the previous release's schema.
- [ ] Named prepared statements are either not used or verified working with `max_prepared_statements=100`.

#### M1-DB-02 - Roles, extensions and UUIDv7
Size: M - Owner: Claude - Deps: M1-REPO-02
Status: done - Roles `app_owner` / `app_user` (NOBYPASSRLS), pg_trgm, app-side UUIDv7; 14 migrations.
- [ ] Roles `migrator` (owner of all objects) and `app` (non-owner, no BYPASSRLS, no CREATE) created by a bootstrap migration/script; `app` has no privileges by default, only explicit grants per table.
- [ ] A role-audit script asserts: `app` and any future reporting/support roles are neither superuser nor BYPASSRLS; runs in CI.
- [ ] UUIDv7 generated app-side (single code path for PG 16 and 18); a unit test shows ids sort by creation time; `pg_trgm` installed.
- [ ] Documented procedure for a controlled superuser path for backfills (FORCE makes the owner see 0 rows without a tenant).

### E1.3 Tenancy and isolation (never cut)

#### M1-TEN-01 - `createTenantTable` migration helper and the NULLIF policy
Size: M - Owner: Claude - Deps: M1-DB-01, M1-DB-02
Status: done - Tenant-table helper, NULLIF policies, FORCE RLS.
The single approved way to create a tenant table (spike finding F1).
- [ ] Helper emits `tenant_id uuid NOT NULL`, `created_at`, `updated_at`, `created_by`, `archived_at`, `company_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, and policy `tenant_isolation` with both `USING` and `WITH CHECK` of `tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid)`.
- [ ] Helper adds an index with `tenant_id` as the leading column and supports composite keys `(tenant_id, id)` and composite foreign keys.
- [ ] Unit tests prove: unset GUC returns 0 rows; a used pooled connection (GUC `''`) returns 0 rows and does not raise error 22P02; inserting a foreign `tenant_id` fails with 42501.
- [ ] Granting privileges to `app` is part of the helper (DML only, no DDL, no grants on partitions).

#### M1-TEN-02 - `withTenantTx` and `TenantRepository`
Size: L - Owner: Claude - Deps: M1-TEN-01
Status: done - `TenancyService.withTenantTx` and `TenantRepository`.
The only code path to tenant data (architecture A1, A6).
- [ ] `withTenantTx(ctx, fn)` opens an explicit transaction and calls `set_config('app.tenant_id' | 'app.actor_id' | 'app.request_id', value, true)` before any query; no session-level `SET` exists anywhere (a grep-based test fails the build if `SET app.` without `LOCAL` appears).
- [ ] `TenantRepository` base class exposes the query builder only inside a transaction; calling it outside throws.
- [ ] ESLint rule (or dependency-boundary rule) forbids importing the DB driver outside `tenancy`; a deliberate violation in a fixture fails lint.
- [ ] Errors roll back data, audit row and outbox row together (test with a forced failure after the audit insert).

#### M1-TEN-03 - Schema lint
Size: L - Owner: Claude - Deps: M1-TEN-01
Status: done - `app.schema_lint()` and the role audit run in CI.
Runs in CI against a freshly migrated database (architecture 5.3, 8.5).
- [ ] Every table is classified `tenant`, `non-tenant` or `partition`; an unclassified table fails the build.
- [ ] Tenant tables must have `tenant_id`, RLS enabled and forced, a policy in the NULLIF form with `WITH CHECK`, and a leading-`tenant_id` index; foreign keys between tenant tables must be composite `(tenant_id, id)`.
- [ ] Views must be `security_invoker = true`; any `SECURITY DEFINER` function fails the build.
- [ ] Any role other than the owner holding privileges on a partition fails the build; `app`/support/reporting roles with BYPASSRLS or superuser fail the build.
- [ ] Each rule has a failing fixture migration proving the rule fires.

#### M1-TEN-04 - Two-tenant isolation harness (direct connection)
Size: L - Owner: Claude - Deps: M1-TEN-02, M1-TEN-03
Status: done - Two-tenant isolation harness plus the route-replay harness for registry routes.
Ports the spike tests (`docs/validation/spike_rls_pgbouncer.md` tests a, b, b3, c, e, f, h) into the permanent suite.
- [ ] Fixtures create two tenants with overlapping data; tests cover: A sees only A; unset context returns 0 rows and inserts fail with 42501; NULLIF case (connection reused after a tenant tx returns 0 rows, not 22P02); 600 interleaved concurrent transactions with zero cross-tenant reads; `WITH CHECK` blocks writing a foreign `tenant_id`; `security_invoker` view respects RLS; owner without a tenant sees 0 rows (FORCE).
- [ ] **Route replay**: every registered HTTP route is called with tenant B's credentials against tenant A's resource IDs and must return 404/403; the harness fails if a route is not registered with it.
- [ ] Runs on PostgreSQL 16 and 18 in CI (matrix) and locally with `make test-isolation`.
- [ ] Suite is the first required status check on every PR.

#### M1-TEN-05 - Isolation suite through PgBouncer with negative control
Size: M - Owner: Claude - Deps: M1-TEN-04, M1-REPO-03
Status: done - Isolation suite also runs through PgBouncer with the negative control.
- [ ] The same suite runs through PgBouncer 1.26.1+ in transaction mode (`max_prepared_statements=100`).
- [ ] **Negative control**: a deliberate session-level `SET app.tenant_id` through the `pool_size=1` alias must be detected as a leak; the test passes only if the leak is observed, so a green run proves the harness can fail.
- [ ] Added cases: a transaction that fails mid-way and the next borrower sees no tenant; no GUC value visible to 80 autocommit queries outside any transaction; named prepared statements survive pooling.
- [ ] CI fails if the negative control stops detecting the leak (for example if pooling is accidentally bypassed).

#### M1-TEN-06 - Partition grant rule and direct-partition test
Size: M - Owner: Claude - Deps: M1-TEN-03, M1-PLAT-04
Status: done - Partition grant rule in the schema lint; direct-partition test.
(Spike finding F2.)
- [ ] `audit_log` is range-partitioned by month; partitions are created by the `migrator` role (rotation job runs as the owner) with no grants to `app`; `app` holds privileges on the parent only.
- [ ] Optional defence in depth: each partition has `FORCE` RLS and the same policy.
- [ ] Isolation test: as `app`, `SELECT` from a named partition returns permission denied (42501); via the parent, select and insert routing still work.
- [ ] Schema lint (M1-TEN-03) fails if a migration grants anything on a partition; default privileges do not cover partitions.
- [ ] Creating next month's partition works with no manual step (job tested by advancing the clock).

#### M1-TEN-07 - Control-plane module (minimal)
Size: M - Owner: Claude - Deps: M1-TEN-02
Status: done - Control-plane module.
- [ ] Tables `tenant`, `company` (default company per tenant), `cell_map` with `resolveTenant(tenantId)` always returning cell `us-1` (a constant `local` in Self-hosted later); `entitlementsFor(tenantId)` returns an "all modules on" stub behind the `EntitlementSource` interface.
- [ ] Tenant status (`active`, `suspended`, `deleting`); requests and jobs for a non-active tenant are rejected.
- [ ] Control-plane tables are accessed by a restricted role/schema path and classified `non-tenant` in the lint, with justification recorded.

#### M1-TEN-08 - `identity` schema for pre-tenant lookups
Size: M - Owner: Claude - Deps: M1-TEN-07
Status: done - `identity` schema for pre-tenant lookups.
Resolves architecture Appendix A item 2 (authn runs before the tenant is known).
- [ ] Schema `identity` holds only hashes and ids needed before tenant resolution: session lookup, invitation token lookup, API-key hash lookup (table created, populated in M5), SSO domain map.
- [ ] `app` has the minimum grants (no unrelated columns), tables are classified `non-tenant` with an explicit reason, and no `SECURITY DEFINER` is used.
- [ ] Test: with no tenant set, `app` can resolve a session token hash to `{tenant_id, user_id}` and cannot read any tenant table.
- [ ] Failed logins and invalid API keys write to a control-plane security log table, not the tenant audit log.

#### M1-TEN-09 - Tenant bootstrap
Size: M - Owner: Claude - Deps: M1-TEN-07, M1-AUTH-01
Status: done - Tenant bootstrap CLI and service.
- [ ] CLI/API-internal `bootstrapTenant({name, ownerEmail})` creates tenant, default company, Owner user (invite email sent), built-in roles, default status labels, default categories; idempotent on rerun.
- [ ] The same function is what Self-hosted first-run will call (M4); there is no separate code path. (Since 2026-12-02 the operator console of the Cloud beta, M4-TOPS-01, calls it too; the self-hosted first-run, M4-BND-03, waits for that edition.)
- [ ] Two tenants bootstrapped back to back share no rows (isolation test).

### E1.4 Platform kernel

#### M1-PLAT-01 - NestJS 12 + Fastify 5 application skeleton
Size: L - Owner: Claude - Deps: M1-REPO-01
Status: done - NestJS 12 on Fastify 5, ESM, zod-validated config.
- [ ] ESM-first NestJS 12 on Fastify 5 with a typed config module (env validated with zod, fails fast), graceful shutdown, `APP_ROLE` bootstrap for `api`, `worker`, `scheduler`, `migrate`.
- [ ] Module layout from architecture 4 (`registry`, `identity-access`, `tenancy`, `audit`, `events`, `jobs`, `files`, `notifications`, `control-plane`, ...) with public facades only.
- [ ] Boundary lint (dependency-cruiser or ESLint boundaries; tool chosen in an ADR): a module importing another module's internals fails CI; platform kernel never imports domain modules.
- [ ] `GET /healthz` (liveness) and `GET /readyz` (DB reachable, migrations current) work for the `api` role.

#### M1-PLAT-02 - API conventions
Size: L - Owner: Claude - Deps: M1-PLAT-01, M1-TEN-02
Status: done - problem+json, request id, zod pipe, cursor pagination, ETag/If-Match, Idempotency-Key, bulk convention (ADR 0003).
Pulled forward from M5 because M2 check-out and the M3 retry queue depend on them.
- [ ] `/v1` prefix; errors as RFC 9457 `application/problem+json` with stable `type` codes; request id echoed as `X-Request-Id`.
- [ ] Cursor pagination, filter/sort/field-selection query conventions, a shared list helper used by every list endpoint.
- [ ] `ETag` on resources and `If-Match` on updates (412 on mismatch); tested on assets.
- [ ] `Idempotency-Key` on POST: key and response hash stored in a tenant-scoped table inside the same transaction; replay returns the stored response; same key with different body returns 422; tested with concurrent duplicates.
- [ ] Bulk endpoint convention (up to N items, per-item results) documented and implemented once as a helper.

#### M1-PLAT-03 - OpenAPI 3.1 generation, typed client and API docs
Size: M - Owner: Claude - Deps: M1-PLAT-02
Status: partial - `docs/engineering/openapi.yaml` (generated by `docs/engineering/tools/gen.mjs`, Redocly-linted) is bundled and served at `GET /v1/openapi.json`; `packages/api-client` is generated from it and `generate:check` fails when stale; contract tests walk every route. Not derived from controllers and no static API reference artifact yet.
- [ ] The API build emits an OpenAPI 3.1 document from controllers and zod schemas (`packages/schemas`); required permission per operation appears in the document.
- [ ] `packages/api-client` is generated from the document; CI regenerates it and fails the PR if it differs from the committed client.
- [ ] A static API reference (for example Scalar or Redoc) is built from the document and published as a CI artifact.
- [ ] Web (and later mobile) call the API only through the generated client.

#### M1-PLAT-04 - Audit module
Size: L - Owner: Claude - Deps: M1-TEN-02, M1-TEN-01
Status: done - Audit module and append-only log.
- [ ] `AuditWriter.record(tx, ...)` writes actor (user, api_key, integration, system), action, entity type/id, before/after diff with sensitive fields redacted, IP, user agent, request id, in the same transaction as the change.
- [ ] `audit_log` is an append-only monthly partitioned table; `app` has INSERT and SELECT only (a test proves UPDATE and DELETE fail).
- [ ] `GET /v1/audit-events` with filters (entity, actor, date range) and cursor pagination, requiring `audit:read`.
- [ ] A lint/test fails when a state-changing controller action does not call the audit writer (checked through the route registry).
- [ ] A retention-purge role design is recorded in an ADR (the `app` role cannot delete); purge job itself is M6.

#### M1-PLAT-05 - Events and transactional outbox
Size: M - Owner: Claude - Deps: M1-TEN-02
Status: done - Transactional outbox and relay.
- [ ] `outbox_event` tenant table and `EventsFacade.publish(tx, event)`; events carry tenant id, entity ids, a version and the API representation reference.
- [ ] Outbox relay (worker role) claims rows per tenant under tenant context and dispatches to in-process subscribers; failed dispatch retries with backoff.
- [ ] A test proves a rolled-back transaction leaves no outbox row and a committed one is delivered exactly once to a test subscriber.

#### M1-PLAT-06 - Jobs module on pg-boss 12.x
Size: L - Owner: Claude - Deps: M1-TEN-02, M1-DB-01
Status: done - pg-boss 12 jobs module.
Implements the rules from architecture 5.2 and spike findings F5.
- [ ] pg-boss sits behind a queue adapter interface; runtime uses `createSchema: false, migrate: false, supervise: false, schedule: false`; schema creation and upgrades run in `migrate` over the direct connection as `migrator`; one maintenance instance runs as the owner.
- [ ] `useListenNotify` stays false and no queue is created with `notify: true`; workers poll every 1-2 s; a test or lint fails if `notify` is enabled.
- [ ] Runtime role has `USAGE` on schema `pgboss`, DML on tables/sequences and `EXECUTE` on functions, via `ALTER DEFAULT PRIVILEGES FOR ROLE migrator`; a post-upgrade test re-verifies grants.
- [ ] `enqueue(tx, name, {tenantId, ...ids})` uses `send(..., {db: {executeSql}})` inside the tenant transaction (committed together or not at all); handlers run only inside `withTenantTx` and the wrapper refuses to run a handler without tenant context.
- [ ] Payload lint: job payloads may contain ids only (no free-text fields); a failing fixture proves it.
- [ ] Dead-letter queue exists and is readable through an admin API.
- [ ] Spike scenario S3 is reproduced as an integration test: 100 jobs across two tenants through PgBouncer, zero RLS violations.

#### M1-PLAT-07 - Worker and scheduler role skeletons
Size: M - Owner: Claude - Deps: M1-PLAT-06
Status: done - Worker and scheduler roles with ops server.
- [ ] `worker` registers handlers and exposes a heartbeat health file/endpoint; per-tenant concurrency limit and priority classes (interactive > scheduled > bulk) configurable.
- [ ] `scheduler` registers singleton-keyed cron producers that enumerate tenants from the control plane and enqueue one job per tenant; running two schedulers does not duplicate jobs (test).
- [ ] First real jobs: partition rotation (M1-TEN-06) and a no-op `tenant.heartbeat` used by tests.

#### M1-PLAT-08 - Crypto module (KeyProvider, envelope encryption)
Size: M - Owner: Claude - Deps: M1-PLAT-01
Status: done - SecretBox envelope encryption with a file-based master key.
Needed in M1 because TOTP secrets are encrypted at rest; reused by webhooks and importers later.
- [ ] `KeyProvider.wrap/unwrap` with a file/env master-key implementation (the Self-hosted default) and an interface ready for AWS KMS (M6).
- [ ] AES-256-GCM envelope helper binds an encryption context of `tenant_id` + `purpose`; ciphertext copied to another tenant or purpose fails to decrypt (test); key version stored for rotation; rotation re-wraps data keys without re-encrypting payloads.
- [ ] `SecretsProvider.get` reads env/Docker-secret files; no secret is ever logged (log-redaction test).

#### M1-PLAT-09 - Mail adapter and templates
Size: M - Owner: Claude - Deps: M1-PLAT-06
Status: done - Mail adapter, templates and the `mail.send` job; Mailpit in dev and CI.
- [ ] `MailAdapter` with an SMTP implementation (Mailpit in dev); sending happens via a worker job, never inline in a request.
- [ ] Localised template mechanism (English catalogue only) for invitation and password reset emails; plain-text and HTML parts.
- [ ] Dev e2e test reads the message from the Mailpit API.

### E1.5 Identity and access

#### M1-AUTH-01 - RBAC model and policy layer
Size: L - Owner: Claude - Deps: M1-TEN-01, M1-PLAT-01
Status: done - Roles, permissions and the policy layer; role x operation matrix test.
- [ ] Tables `user_account`, `role`, `role_assignment` (scope columns `scope_type` tenant|company|location, `scope_id` nullable; only tenant scope enforced in M1, location scope lands in M2-LOC-03).
- [ ] Permission catalogue as `resource:action` strings; built-in roles Owner, Admin, Asset Manager, Technician/Auditor, Viewer/Employee seeded per tenant with documented permission bundles.
- [ ] `PolicyService.can(principal, permission, resource)` is the only authorisation entry point; controllers declare required permissions in a decorator that also feeds OpenAPI.
- [ ] Auto-generated role x endpoint matrix test fails if a route has no declared permission.

#### M1-AUTH-02 - Email and password authentication
Size: M - Owner: Claude - Deps: M1-AUTH-01, M1-TEN-08
Status: done - Argon2id passwords, breached-password check; throttling and lockout are stored in Postgres, not Redis.
- [ ] argon2id password hashing with documented parameters; login endpoint with constant-time failure behaviour for unknown accounts.
- [ ] Breached-password check through a pluggable provider: a bundled local list (works offline, needed by Self-hosted) and an optional online k-anonymity provider.
- [ ] Throttling and lockout per account and per IP using Redis; failures logged to the security log (M1-TEN-08).
- [ ] Password policy (minimum length, no composition rules) documented; tests cover timing parity for unknown vs known email.

#### M1-AUTH-03 - Browser sessions
Size: L - Owner: Claude - Deps: M1-AUTH-02
Status: done - Cookie sessions with idle/absolute timeouts, CSRF token, rotation on MFA.
- [ ] Server-side sessions in the `identity` schema, token stored hashed; cookie `__Host-` prefixed, `HttpOnly`, `Secure`, `SameSite`; idle and absolute timeouts configurable.
- [ ] CSRF protection on every cookie-authenticated mutation (test: mutation without token rejected).
- [ ] Device list endpoint with last-seen, IP, user agent; user and admin can revoke a session; revoked sessions fail on the next request.
- [ ] Session fixation test: session id changes on login and on privilege change.

#### M1-AUTH-04 - MFA (TOTP)
Size: M - Owner: Claude - Deps: M1-AUTH-03, M1-PLAT-08
Status: done - TOTP with replay protection and recovery codes; demo Owner is MFA-enrolled.
Interprets "MFA-ready" as TOTP fully working plus enforcement hooks; passkeys are out of M1 (Should, later).
- [ ] Enrolment returns a provisioning URI/QR; secret stored envelope-encrypted; verify-then-activate flow; 10 single-use recovery codes stored hashed.
- [ ] Login with MFA enabled requires a valid TOTP or recovery code; replay of the same code within its window is rejected; attempts are throttled.
- [ ] Tenant setting `mfa_required` (Owner/Admin roles at minimum) blocks access to non-MFA endpoints until enrolment; disable/reset flow requires re-authentication.
- [ ] Seed users include one MFA-enrolled Owner for demos.

#### M1-AUTH-05 - Invitations and password reset
Size: M - Owner: Claude - Deps: M1-AUTH-02, M1-PLAT-09
Status: done - Invitations and password reset by mail.
- [ ] Admin creates an invitation (email, role); token stored hashed with expiry; accepting sets the password and (if required) forces MFA enrolment.
- [ ] Password reset request never reveals whether an email exists; reset invalidates all sessions; tokens are single-use.
- [ ] Re-sending and revoking invitations works; expired tokens give a clear error.

#### M1-AUTH-06 - Tenant resolution middleware
Size: M - Owner: Claude - Deps: M1-AUTH-03, M1-TEN-07
Status: done - Tenant derived from the credential only.
- [ ] Tenant comes only from the authenticated principal (never a client header/body); the request pipeline is: rate limit, authn lookup in `identity`, tenant active/cell check, authorise, then `withTenantTx`.
- [ ] If a hostname hint is present and disagrees with the principal's tenant the request is rejected.
- [ ] Test: a request carrying tenant B's id in header, query and body while authenticated as tenant A still operates only on tenant A.

#### M1-AUTH-07 - User management API
Size: M - Owner: Claude - Deps: M1-AUTH-05
Status: done - User management API.
- [ ] CRUD for login users (list, get, update name/role, deactivate/reactivate); the last Owner cannot be removed or demoted.
- [ ] Role changes and deactivation revoke the user's sessions; both are audited.
- [ ] Permissions enforced per role matrix (Admin cannot grant Owner).

#### M1-AUTH-08 - Auth security test suite
Size: M - Owner: Claude - Deps: M1-AUTH-04, M1-AUTH-06
Status: done - Auth security suite.
- [ ] Automated tests: brute force throttling, session fixation, CSRF, expired/revoked session, MFA bypass attempts (skipping the challenge endpoint), privilege escalation through role endpoints.
- [ ] OWASP ASVS L2 checklist file created with authentication/session items marked and linked to tests.
- [ ] Run as part of the integration job, not optional.

### E1.6 Registry domain

#### M1-REG-01 - Categories
Size: M - Owner: Claude - Deps: M1-TEN-01, M1-AUTH-01
Status: done - Categories (asset kinds, tag prefix).
- [ ] `category` tenant table with `kind` (asset now; accessory, consumable, component, license reserved), name unique per tenant, optional parent display grouping not required.
- [ ] CRUD API with permissions, audit, ETag; deleting a category in use is refused with a problem response listing counts.
- [ ] Isolation suite covers the new routes and table automatically.

#### M1-REG-02 - Manufacturers and models
Size: M - Owner: Claude - Deps: M1-REG-01
Status: done - Manufacturers and models.
- [ ] `manufacturer` and `asset_model` tables (model: manufacturer, default category, model number, default depreciation months, default EOL date, image reference nullable until M2).
- [ ] CRUD API; composite foreign keys; uniqueness per tenant (manufacturer name, model number within manufacturer).
- [ ] Models can be filtered by category/manufacturer and text-searched.

#### M1-REG-03 - Status labels with fixed state types
Size: M - Owner: Both - Deps: M1-REG-01, S0-DATA-01
Status: done - Status labels with fixed state types; `StatusLabel.color` is still stored and returned.
Configurable names mapped to fixed state types (plan 5.3).
- [ ] State types are fixed in code: ready, assigned, pending, in_repair, archived (retired/disposed), lost (final set confirmed in S0-DATA-01; the plan lists two slightly different sets).
- [ ] Tenant admins create/rename/reorder/colour labels, each mapped to exactly one state type; a default label per state type is seeded and cannot be deleted; labels in use cannot be deleted.
- [ ] Business rules reference the state type, never the label name (unit test).

#### M1-REG-04 - Custom field definitions and validation
Size: L - Owner: Claude - Deps: M1-REG-01
Status: done - Custom field definitions and validation.
- [ ] `custom_field_definition` per category with types text, number, date, select, multi-select, checkbox, URL; required flag, default, options, help text, display order, filterable flag.
- [ ] Values live in `asset.custom_data` JSONB, validated server-side from the definitions (type coercion, unknown keys rejected, select values checked); a GIN index supports filtering.
- [ ] Changing a field type is refused when values exist; deleting a field archives it and keeps stored values readable in history.
- [ ] Definitions and values appear in the OpenAPI schema for the asset resource as an open-but-typed object.

#### M1-REG-05 - Assets: create, read, update
Size: L - Owner: Claude - Deps: M1-REG-02, M1-REG-03, M1-REG-04, M1-PLAT-02, M1-PLAT-04
Status: done - Assets create/read/update with ETag, audit and outbox in one transaction.
- [ ] `asset` tenant table: tag (unique per tenant), serial, name, model, category (via model or explicit), status label, purchase date, purchase cost (integer minor units + ISO currency), order number, warranty end, vendor (nullable), notes, `custom_data`, `parent_asset_id` (column only), `external_source`/`external_id`, `company_id`, `archived_at`.
- [ ] Create/update through `AssetsFacade` with ETag/If-Match, audit and `asset.created`/`asset.updated` outbox events in the same transaction.
- [ ] Duplicate tag in the same tenant returns 409 with a problem type; the same tag in another tenant is allowed (seed proves it).
- [ ] Validation errors list field-level problems including custom fields.

#### M1-REG-06 - Asset tag auto-numbering with templates
Size: M - Owner: Claude - Deps: M1-REG-05
Status: done - Per-tenant template via `GET/PUT /v1/settings/asset-tag-template`, counters per full prefix.
- [ ] Tenant setting for a template (prefix, zero-padded counter width, optional category prefix); counter stored in a per-tenant row locked per allocation, not a global Postgres sequence.
- [ ] 100 parallel creates in one tenant produce 100 distinct, gap-tolerant tags; two tenants allocate independently.
- [ ] Manual tag entry overrides the template; template changes never rewrite existing tags.

#### M1-REG-07 - Asset list, filters and performance budget
Size: L - Owner: Claude - Deps: M1-REG-05
Status: done - List p95 61 ms on 2 x 50,000 assets (budget 500 ms), measured with `scripts/ci/perf-check.mjs`.
- [ ] `GET /v1/assets` supports filters (status, state type, category, model, manufacturer, vendor, archived, text) plus custom-field filters through JSONB, sorting and cursor pagination.
- [ ] Indexes lead with `tenant_id`; query plans captured in a test fixture.
- [ ] On a seeded 50,000-asset tenant (with a second 50,000-asset tenant present), list p95 < 500 ms server side (plan P9) measured by the perf job (M1-CI-05).
- [ ] Results never include another tenant's rows (isolation test on the perf dataset).

#### M1-REG-08 - Search and exact tag/serial lookup
Size: M - Owner: Claude - Deps: M1-REG-05
Status: done - Search p95 89 ms (budget 200 ms), tag lookup p95 56 ms (budget 150 ms) on 2 x 50,000 assets.
- [ ] `tsvector` + `pg_trgm` indexes (tenant-scoped); `GET /v1/search?q=` returns assets now and is structured to add more entity types later.
- [ ] Exact-match fast path `GET /v1/assets?tag=` and `?serial=` (the scan/keyboard-wedge critical path) with p95 < 150 ms on the 50k dataset.
- [ ] Global search p95 < 200 ms on the 50k dataset; ranking puts exact tag/serial first.

#### M1-REG-09 - Clone and bulk operations
Size: M - Owner: Claude - Deps: M1-REG-05, M1-PLAT-02
Status: done - `POST /v1/assets/{id}/clone` and `bulk-update|bulk-archive|bulk-restore` (100 ids, per-item results); the web uses the bulk endpoints.
- [ ] Clone creates N copies from a source asset with fresh tags (template) and cleared serials; choose which fields to copy.
- [ ] Bulk update (status, category, model, custom fields) and bulk archive on up to the documented N items per request with per-item results; one audit entry per asset plus a parent bulk-operation record.
- [ ] A failure in one item does not roll back the others and is reported in the response; idempotent with `Idempotency-Key`.

#### M1-REG-10 - Archive and restore
Size: S - Owner: Claude - Deps: M1-REG-05
Status: done - Archive and restore, single and bulk.
- [ ] Soft delete via `archived_at`; archived assets are hidden by default, retrievable with a filter, and restorable.
- [ ] Hard delete does not exist for users; archive/restore are audited and emit events.
- [ ] Archived assets are excluded from "active asset" counts (needed for billing and Free-tier limits later).

#### M1-REG-11 - Vendors (simple)
Size: S - Owner: Claude - Deps: M1-TEN-01
Status: done - Vendors.
- [ ] `vendor` tenant table (name, contact name/email/phone, URL, notes) with CRUD API; assets reference vendors through a composite FK.
- [ ] Deleting a vendor in use is refused with counts.

### E1.7 Web admin

#### M1-WEB-10 - Static-export spike and CI feature check (do first)
Size: M - Owner: Claude - Deps: M1-REPO-01
Status: done - ADR 0002 and the forbidden-feature check.
Week-1 spike required by architecture section 3.
- [ ] A minimal Next.js 16 `output: 'export'` app proves deep links, hard refresh, back/forward and QR-style deep links (`/s/<code>`) using query-string detail routes (for example `/assets/view?id=`) and SPA fallback; Playwright tests keep these cases forever.
- [ ] A CI check fails the web build if `proxy.ts`/middleware, `rewrites`, `redirects`, `headers`, Server Actions, cookies APIs or the default image loader appear.
- [ ] Decision recorded as an ADR: query-string routes vs single optional catch-all page; the choice is applied by M1-WEB-01.
- [ ] Notes on how Caddy (M4) and CloudFront (M6) must provide the SPA fallback and security headers.

#### M1-WEB-01 - Web app shell, routing, API client, i18n
Size: L - Owner: Claude - Deps: M1-WEB-10, M1-PLAT-03
Status: done - Static-export shell, generated typed client, i18n; the legacy zod client is gone.
- [ ] Next.js 16 App Router static export; client-side data layer over the generated `api-client` with typed errors, optimistic concurrency (ETag) handling and request-id display in error toasts.
- [ ] i18n framework wired with an English catalogue only; locale, timezone and currency formatting helpers; no hard-coded user-facing strings (lint rule).
- [ ] Auth guard and session bootstrap (`/me`), idle-timeout handling, tenant name/branding header.
- [ ] No API base URL baked into the bundle (same-origin `/v1`).

#### M1-WEB-02 - Design system components
Size: L - Owner: Both - Deps: S0-DES-01, M1-REPO-01
Status: done - Design-system components; founder acceptance is M1-UX-01.
Implements the Sprint 0 design system from `packages/ui-tokens`.
- [ ] Tokens (colour, spacing, type, radius, elevation) compiled to CSS variables with light/dark themes; components: button, input, select/combobox, checkbox, date input, table, tabs, dialog, drawer, toast, badge, empty state, form layout, skeleton.
- [ ] Every component is keyboard-operable and passes automated axe checks (WCAG 2.2 AA target); focus management is tested for dialogs.
- [ ] Storybook (or equivalent) catalogue builds in CI.
- [ ] Layouts verified at 375, 768 and 1440 px (responsive requirement).
- [ ] Founder accepts the look and feel in M1-UX-01.

#### M1-WEB-03 - Authentication screens
Size: M - Owner: Both - Deps: M1-WEB-01, M1-AUTH-05
Status: done - Login, MFA, invitation accept, password reset, enrolment.
- [ ] Login, MFA challenge (TOTP and recovery code), accept invitation, forgot/reset password, MFA enrolment with QR, session/device list with revoke.
- [ ] Error states do not reveal whether an account exists; lockout and throttle messages are clear.
- [ ] Playwright covers login to logout including MFA.

#### M1-WEB-04 - Navigation shell and command palette
Size: M - Owner: Both - Deps: M1-WEB-02, M1-REG-08
Status: done - Navigation shell and command palette with live search.
- [ ] Role-aware navigation and empty states; user menu; responsive collapse.
- [ ] Command palette (Ctrl/Cmd+K): navigate to screens, search assets by tag/serial/name, run "new asset"; palette results come from `/v1/search`.
- [ ] Keyboard-first: documented shortcuts, no keyboard traps.

#### M1-WEB-05 - Category and custom-field admin
Size: L - Owner: Both - Deps: M1-REG-04, M1-WEB-02
Status: done - Categories and custom-field builder.
- [ ] Categories list/create/edit; field builder supports all types, ordering by drag or buttons, options editor, required/filterable flags, with a live preview of the form.
- [ ] Destructive actions explain impact (counts of assets affected).
- [ ] Playwright creates a category with one field of each type.

#### M1-WEB-06 - Models, status labels, tag numbering and vendors screens
Size: M - Owner: Both - Deps: M1-REG-02, M1-REG-03, M1-REG-06, M1-REG-11, M1-WEB-02
Status: done - Models, status labels, vendors, tag numbering (template + category prefix).
- [ ] CRUD screens for manufacturers, models, status labels (state type picker), tag template with live example, vendors.
- [ ] Inline validation matches API problem responses.

#### M1-WEB-07 - Assets list screen
Size: L - Owner: Both - Deps: M1-REG-07, M1-WEB-02
Status: done - Assets list with filters, saved views, columns, bulk actions.
- [ ] Virtualised table with column chooser, filters including custom fields, sort, cursor pagination and row selection with bulk actions (edit, archive).
- [ ] Remains responsive with the 50k dataset (first meaningful paint under 1 s on the founder's machine, manual measurement recorded).
- [ ] Keyboard navigation of rows and a "copy tag" affordance.

#### M1-WEB-08 - Asset detail, create and edit
Size: L - Owner: Both - Deps: M1-REG-05, M1-REG-09, M1-WEB-07
Status: partial - Detail, create, edit (412 handling) and clone work; the history tab and the location pickers are empty on the M1 API (their endpoints are M2) and fill in once those exist.
- [ ] Detail page on a query-string route (`/assets/view?id=`) with sections for core fields, purchase info, custom fields and a placeholder "history" tab (filled in M2).
- [ ] Create/edit forms render custom fields dynamically, handle ETag conflicts (412) with a merge prompt, and support clone and archive/restore.
- [ ] Usable at 375 px width.

#### M1-WEB-09 - Users, roles and invitations screens
Size: M - Owner: Both - Deps: M1-AUTH-07, M1-WEB-02
Status: done - Users, roles, invitations.
- [ ] User list, invite dialog, role change, deactivate; pending invitations list with resend/revoke; MFA-required setting.
- [ ] Controls hidden/disabled per permission and enforced server side.

#### M1-WEB-11 - End-to-end smoke suite
Size: M - Owner: Claude - Deps: M1-WEB-03, M1-WEB-08, M1-CI-04
Status: done - Playwright project `real` (`apps/web/e2e-real`) against the compose stack; CI job `web-e2e-real`. Includes model creation, bulk edit, the second tenant getting 404, the invitation mail in Mailpit.
- [ ] Playwright against the Compose stack: login, create category + field, create model, create asset, search by tag, bulk edit, archive, logout; second tenant cannot reach the first tenant's asset URL.
- [ ] Runs in CI on every PR to `main` with traces and screenshots on failure.

### E1.8 CI quality gates

#### M1-CI-01 - PR pipeline (lint, typecheck, unit)
Size: M - Owner: Claude - Deps: M1-REPO-01
Status: done - PR pipeline with Turborepo cache and the CI gate; verified locally, branch protection is the founder's (F-01) and the first hosted run is pending.
- [ ] GitHub Actions workflow runs lint, typecheck, boundary lint and unit tests with Turborepo caching; required status checks configured on `main` (branch protection set by the founder, F-01).
- [ ] Total PR pipeline time reported; target under 15 minutes.

#### M1-CI-02 - Integration job with PostgreSQL matrix
Size: M - Owner: Claude - Deps: M1-CI-01, M1-TEN-04
Status: done - Postgres 16/18 matrix, direct and pooled, no skipped tests; verified locally, first hosted run pending.
- [ ] Matrix of `postgres:16` and `postgres:18` service containers; migrations applied as `migrator`, tests run as `app`; schema lint and isolation suite included.
- [ ] A second pass runs the suite through PgBouncer 1.26.1+ (M1-TEN-05).

#### M1-CI-03 - Security scanning
Size: M - Owner: Claude - Deps: M1-CI-01, M1-REPO-04
Status: done - CodeQL, dependency audit with an expiring allow-list, gitleaks, Trivy (0 exceptions) and a CycloneDX SBOM; verified locally.
- [ ] SAST (CodeQL or Semgrep), SCA (osv-scanner or `pnpm audit` with allow-list), secret scanning (gitleaks) on every PR.
- [ ] Trivy scans the runtime image and fails on fixable critical/high; SBOM generated (syft) and stored as an artifact.
- [ ] Exceptions require an expiring entry in a reviewed allow-list file.

#### M1-CI-04 - Image build and Compose smoke test
Size: M - Owner: Claude - Deps: M1-REPO-02, M1-CI-01
Status: done - Image built once and reused by smoke, real-stack e2e, scan and GHCR push; the smoke makes an authenticated call.
- [ ] On merge to `main`, build the backend runtime image, tag with the git SHA, push to GHCR (dev registry); build the static web export as an artifact.
- [ ] A job brings up the Compose stack in CI and hits `/readyz` plus one authenticated API call.

#### M1-CI-05 - Performance budget job
Size: M - Owner: Claude - Deps: M1-REG-07, M1-REG-08
Status: done - `scripts/ci/perf-seed.sh` seeds 2 x 50,000; registry budgets are enforced; first nightly run pending.
- [ ] Nightly job seeds 2 x 50,000 assets and measures asset list p95, search p95, tag lookup p95 with k6 or autocannon; fails on budget breach (list < 500 ms, search < 200 ms, tag lookup < 150 ms).
- [ ] Results trend is stored as a CI artifact/summary.

### E1.9 Observability, docs and acceptance

#### M1-OPS-01 - Logging, metrics, tracing and health basics
Size: M - Owner: Claude - Deps: M1-PLAT-01, M1-AUTH-06
Status: done - pino with redaction, metrics on an internal port, health and readiness probes.
- [ ] Structured JSON logs (pino) with `request_id`, `tenant_id`, `actor_id`; a redaction test proves passwords, tokens and keys never appear.
- [ ] OpenTelemetry tracing with `tenant_id` as a span/log attribute and not a metric label; Prometheus `/metrics` (RED metrics per route, DB pool, queue depth) on an internal port.
- [x] Optional Sentry via env var; errors carry request id. Done in 0.8.5 (AUDIT B.117, M6-MON-01).

#### M1-DOC-01 - ADRs, developer guide and tenancy threat model
Size: M - Owner: Claude - Deps: M1-TEN-05
Status: done - ADR index (0001-0005), developer guide, tenancy threat model.
- [ ] `docs/adr/` with ADRs for data access layer, migration tool, boundary-lint tool, web routing, ID strategy, state types, breached-password provider.
- [ ] Developer guide (setup, `make test-isolation`, how to add a tenant table and a route, expand/contract rules) and a repo-level agent guide for Claude's workflow and sub-agent conventions.
- [ ] Short tenancy threat model recording known exposures: `pgboss.*` has no RLS (ids-only payloads), `identity` and control-plane tables are non-RLS, superuser/BYPASSRLS ignores FORCE, partition rule, restore granularity.

#### M1-UX-01 - M1 founder acceptance walk-through
Size: S - Owner: Founder - Deps: all M1 stories
Status: done - Founder walk-through completed 2026-11-19. Findings fixed during the walk-through: cramped inline role selects and a stray tab-list scrollbar (0c54616), no way to turn off two-step verification or regenerate recovery codes (5e62b98); follow-up logged as M2-AUTH-01 (MFA policy in /me).
- [x] Founder completes the exit-criteria script from a clean clone and records findings as new stories or defects.
- [x] Look and feel (design system) and screen flows accepted or change requests logged.
- [ ] Founder confirms the isolation demo: a second-tenant user cannot reach the first tenant's data through UI and API.

---

## 3. Milestone M2 - Custody, labels and import

**Goal.** Make the registry useful on a real desk: know where every asset is and who has it, print labels, and get an existing spreadsheet (including a Google Admin ChromeOS export) in with a safe dry run. Add the K-12 workflows (loaner pool, repair log, accessories/consumables) that decision 1 made Musts.

**Exit criteria (demoable outcome).** Using only the web app on the Compose stack, the founder: (1) imports a real spreadsheet and a real Google Admin ChromeOS CSV (founder-supplied, F-09) through the wizard, reviews the dry-run preview and error report, then commits; (2) builds a location tree (site > building > room) and moves assets between locations; (3) checks a laptop out to a person, transfers it, checks it in with a photo, and sees the full chain-of-custody timeline; (4) generates a PDF label sheet with QR and Code128 labels, prints it on the real label stock (F-02), and resolves a printed label with a USB keyboard-wedge scanner and with a phone camera (opens the web scan landing page); (5) runs a loaner day: quick check-out of five loaner Chromebooks with default due dates, one goes overdue and triggers an email/in-app alert, bulk check-in; (6) opens a repair record with cost and attachment, which sets the asset to "in repair", and closes it; (7) checks out accessories and consumes consumables, with a low-stock alert; and (8) the isolation suite (direct and pooled) still passes with every new table and route covered.

**Out of scope for M2:** mobile app, stocktake, licenses, reports/dashboard, webhooks, API keys, Snipe-IT importer, import undo (v1.1, but before-images are recorded), label template editor (v1.1; fixed templates only).

**Epics**

| Epic | Area | Stories |
|---|---|---|
| E2.1 Locations and people | LOC, USR | 6 |
| E2.2 Lifecycle: check-out, check-in, transfer, history | LIFE | 8 |
| E2.3 Files and attachments | FILE | 4 |
| E2.4 Accessories and consumables | ACC | 4 |
| E2.5 Loaner pool | LOAN | 4 |
| E2.6 Repair log | MNT | 2 |
| E2.7 Codes and labels | TAG | 4 |
| E2.8 CSV import with dry run | IMP | 9 |
| E2.9 Notifications and saved views | NOT, REG | 4 |
| E2.10 Quality, docs, acceptance | SEC, OPS, DOC, UX | 5 |
| E2.11 Deferred from wave 1 integration | LIFE, REG, USR, UX | 4 |
| E2.12 Founder requests 2026-11-24 | LOC, ORG | 3 |
| E2.13 Model stock and receiving | REG | 1 |

**Suggested build order.** LOC-01/02, USR-01, LIFE-01..03 and FILE-01 first (everything else depends on custody and files); then TAG, ACC, MNT, NOT-01 in parallel; IMP-01..05 in parallel with the UI work; LOAN after NOT-01; LOC-03 (scoping) last because it touches every query path.

### E2.1 Locations and people

#### M2-LOC-01 - Location hierarchy
Size: L - Owner: Claude - Deps: M1-TEN-01, M1-REG-05
Status: done (M2 wave 1) - `app.location` with trigger-maintained `ancestor_ids` and `depth` (ED-07), ten-level limit (`too-deep`), cycle check (`cycle`) plus a per-tenant advisory lock for moves, `asset_count` / `direct_asset_count` / `child_count`, archive refused with usage counts; migration 0040.
- [ ] `location` tenant table with parent, type (site, building, floor, room, other), address/notes, optional geo; unique name per parent; a subtree path encoding chosen by ADR (materialized path or `ltree`) with an index that supports "all descendants" queries.
- [ ] Cycle creation and reparenting under a descendant are rejected; reparenting updates descendant paths in one transaction; depth limit documented.
- [ ] CRUD API with `asset_count` per node (including descendants), audit and events.
- [ ] Deleting a location with assets or children is refused with counts.

#### M2-LOC-02 - Asset location and moves
Size: M - Owner: Claude - Deps: M2-LOC-01
Status: partial (M2 wave 1) - `asset.location_id` FK, writable on create/update, `POST /v1/assets/{id}/move` and `bulk-move`, filters `location_id` + `include_sublocations`, `expand=location`, history events; the web bulk move (bulk Edit > Location with a history note, location-scoped users only inside their scope) since v0.2.8. Not done: the optional default location on models and categories (the contract has no field). 0.8.6 (B.127): an organisation-wide default instead, the **main site** (`Location.is_main_site`, one per organisation), preselected by the web and phone create forms.
- [ ] Expand migration adds nullable `asset.location_id` (composite FK) using the expand/contract pattern; `asset_model` and category gain an optional default location.
- [ ] `POST /v1/assets/{id}/move` changes location with a note, writing a history event, audit and outbox event; bulk move through the bulk helper.
- [ ] List and search filters include location with "include sublocations".

#### M2-LOC-03 - Location scoping for roles (Should)
Size: L - Owner: Claude - Deps: M2-LOC-01, M1-AUTH-01
Status: done (v0.2.6, 2026-11-25; M2 wave 3 part 2, ED-26) - `scope_type=location` role assignments set on Settings → Users and enforced per permission by an application-layer predicate (`location_id IN` the subtree; RLS stays tenant-only); out of scope is 404 / absent / 422 `not-found` as a target, also for scan resolve and check-out targets; org-only permissions never granted by a scoped assignment; exports and imports carry the requester's scope to the worker (migration 0150); notification recipients filtered; `GET /v1/auth/me` `location_scope` and the "Scoped to" indicator; e2e per surface (`test/scoping`) and a scoped route replay over every route (`test/isolation/scope-replay.e2e.test.ts`).
- [x] Role assignments with `scope_type=location` restrict a principal to a location subtree; `TenantRepository` adds the subtree predicate to every asset-related query for scoped principals.
- [x] Out-of-scope resources return 404 (not 403), including scan resolve and check-out targets.
- [x] Added to the route-replay harness with a scoped-user fixture; RLS stays tenant-only (scoping is an additional app-layer filter).
- [x] A scoped Technician can check out only inside their subtree (test).

#### M2-LOC-04 - Locations admin UI
Size: M - Owner: Both - Deps: M2-LOC-01, M1-WEB-02
Status: done (M2 wave 1) - tree with per-node `asset_count`, create / edit / move / archive, click-through to the filtered asset list, keyboard accessible, axe in light and dark.
- [ ] Tree view with expand/collapse, create/edit/move (drag or picker), per-node asset count and click-through to a filtered asset list.
- [ ] Keyboard accessible; usable at 375 px.

#### M2-USR-01 - People (assignable users)
Size: M - Owner: Claude - Deps: M1-AUTH-01, M2-LOC-01
Status: done (M2 wave 1, ED-01 / ED-15) - separate `app.person` (not credential-less users), one person per login account by trigger (linked by email when the account is created), CRUD with unique email and employee id, forced deactivation with a reason, people search; no explicit link-to-login endpoint.
Assignable-only people share the user model with login users (decision to be recorded in the data model doc).
- [ ] `user_account` supports records without credentials ("person"): name, email, employee id, department (text field), job title, home location, manager (optional), status active/inactive; a person can be linked to a login account later.
- [ ] CRUD API with unique email and employee id per tenant; deactivating a person with assets checked out is refused unless forced with a reason.
- [ ] Persons never receive login emails; audit and events emitted.

#### M2-USR-02 - People UI
Size: M - Owner: Both - Deps: M2-USR-01, M1-WEB-02
Status: done (M2 wave 1; link-to-login from v0.2.5) - people list and detail with assets held and a server-side history tab, create / edit, archive with the force + reason path, person picker; the link-to-login action was added by M2-USR-03 (v0.2.5, ED-22).
- [x] People list/detail with "assets currently held" and a history tab; create/edit; link-to-login action for Admins.
- [x] Person picker component (type-ahead, used by check-out dialogs) with keyboard selection.

#### M2-USR-04 - Add and remove role assignments
Size: S - Owner: Claude - Deps: M2-LOC-03, M1-AUTH-07
Status: done (v0.2.7, 2026-11-25; M2 wave 3 part 2 follow-up, ED-27) - `POST /v1/users/{id}/role-assignments` and `DELETE /v1/users/{id}/role-assignments/{assignment_id}` with `If-Match`; the access dialog of Settings → Users adds an assignment (role plus whole organisation or a location) and removes one after a confirmation; the ED-26 grant rules hold, sessions of the target are revoked, both are audited; 409 for the user's only assignment, the last active administrator, your own last administrator access and a duplicate; API e2e (`test/scoping/role-assignments.e2e.test.ts`), route and scoped replay, mock e2e with axe in light and dark, one real-stack e2e.
- [x] An administrator adds a role to a user for the whole organisation or limited to a location, and removes one assignment at a time; nobody grants wider than they hold (403).
- [x] The user's only assignment, the last active administrator and your own last administrator access cannot be removed (409, nothing changes).
- [x] Each add and remove revokes the target's sessions and is audited.
- [x] Pending logins are listed on the Users tab with a "Pending" badge and can be given access, linked to a person, resent and revoked (a pending login can be linked, ED-27).
- [x] The login picker shows the email and role names under each name and searches the email.

### E2.2 Lifecycle: check-out, check-in, transfer, history

#### M2-LIFE-01 - Assignment model
Size: M - Owner: Claude - Deps: M2-USR-01, M2-LOC-01
Status: done (M2 wave 1) - `app.assignment` with the target check constraint, partial unique index for one open period per asset, composite FKs; `accessory_id` / `loaner_pool_id` columns await their tables (FKs added by the integrator).
- [ ] `assignment` tenant table with exactly one target (`user_id` xor `location_id` xor `parent_asset_id`, enforced by a check constraint), `expected_return_at`, checked-out/in timestamps and actors, notes, quantity (for accessories), acceptance state placeholder.
- [ ] Partial unique index guarantees at most one open assignment per individual asset.
- [ ] Composite foreign keys; schema lint and isolation suite pass without exceptions.

#### M2-LIFE-02 - Check-out API
Size: L - Owner: Claude - Deps: M2-LIFE-01, M1-PLAT-02
Status: done (M2 wave 1, integrated) - `POST /v1/assets/{id}/checkout` returns `{asset, assignment}` with the asset ETag; optional `status_label_id` (a `deployed` label, default as before) and photos linked like at check-in; row lock + unique index: 50 concurrent requests give one 201 and 49 `asset-already-checked-out`; the 409 codes (`asset-already-checked-out`, `asset-not-deployable`, `conflict`) are in the contract.
- [ ] `POST /v1/assets/{id}/checkout` with `Idempotency-Key` and `If-Match`; verifies the asset's state type allows check-out (ready only), locks the row (`SELECT ... FOR UPDATE`), inserts the assignment, moves status to an "assigned" label, writes audit and `asset.checked_out`.
- [ ] 50 concurrent check-outs of the same asset yield exactly one 201 and 49 clean 409 responses (test).
- [ ] Replaying a request with the same `Idempotency-Key` returns the original response and creates no second assignment.
- [ ] Server-side p95 < 300 ms on the 50k dataset (perf job).

#### M2-LIFE-03 - Check-in API
Size: M - Owner: Claude - Deps: M2-LIFE-02, M2-FILE-01
Status: done (M2 wave 1, integrated) - check-in with status, location, `condition` (good|fair|poor|damaged, stored on the assignment and shown in the history), note and photos: `attachment_ids` are validated (same organisation, owned by the asset, not infected or rejected; `pending` is accepted) and re-pointed at the assignment inside the check-in transaction (`entity_type=assignment`); an unknown, foreign or infected id is a `422` with the pointer `/attachment_ids/<n>`. `overdue` is computed on the assignment and the asset, plus the `overdue` filter.
- [ ] `POST /v1/assets/{id}/checkin` with target status label, optional location, condition notes and attachment ids (photo); closes the open assignment; audit and `asset.checked_in`.
- [ ] Check-in of an asset with no open assignment returns a clear 409; idempotent replay works.
- [ ] Overdue state is derived from `expected_return_at` and exposed as a computed field and filter.

#### M2-LIFE-04 - Transfer
Size: M - Owner: Claude - Deps: M2-LIFE-02, M2-LIFE-03
Status: done (M2 wave 1) - transfer in one transaction, one audit entry, one `transferred` history event, rollback test with an injected failure.
- [ ] `POST /v1/assets/{id}/transfer` performs check-in and check-out in a single transaction (user to user, user to location, location to user) with one audit entry and one history event "transferred".
- [ ] A failure in either half rolls back both (test); the asset is never left unassigned.

#### M2-LIFE-05 - Retirement, disposal, lost and found
Size: S - Owner: Claude - Deps: M2-LIFE-03
Status: done (API in M2 wave 1; web screens in v0.2.8, ED-32) - dispose (reason enum + note + date, archived-type status, archived), mark-lost (closes the custody) and mark-found; the state-machine table test covers every state and action. Web (v0.2.8): **Mark as lost or stolen** (also on a checked-out asset, the dialog says the check-out ends), **Mark as found** (status and "Where is it now?") and **Dispose** (reason, date, note; the 409 of accessories still checked out to the asset said plainly) on the asset page, **Dispose** in the bulk bar (one request per asset, checked-out assets left out); a lost or archived status picked by hand in the form or bulk edit points at the actions (the API still accepts it, ED-32); MSW mocks, unit tests, mock e2e with axe (`e2e/lifecycle.spec.ts`), real-stack e2e (`e2e-real/lifecycle.spec.ts`).
- [x] Disposal action sets an archived-type status with reason (enum + free text) and date; disposed assets are excluded from active counts and hidden from default lists. (API wave 1; the **Dispose** dialog on the asset page and in the bulk bar, v0.2.8.)
- [x] Mark lost / mark found actions with notes; lost assets cannot be checked out; found returns them to a chosen ready status. (API wave 1; **Mark as lost or stolen** and **Mark as found** on the asset page, v0.2.8.)
- [x] All transitions covered by a state-machine test table (which state types allow which actions).

#### M2-LIFE-06 - Chain-of-custody history
Size: M - Owner: Claude - Deps: M2-LIFE-04
Status: partial (M2 wave 1) - `GET /v1/assets/{id}/history` and `GET /v1/people/{id}/history` (cursor, actor `{id, display_name}`, filters), `HistoryEvent.payload` documented per event type in the contract, rebuilt from the audit rows in a test; repair events (`repair_opened`, `repair_completed`) are written; location scoping done with M2-LOC-03 (v0.2.6); attachment events are not written yet.
- [ ] `GET /v1/assets/{id}/history` returns a unified, cursor-paginated timeline derived from assignments, moves, status changes, repairs and attachments, with actor and note; also available per person.
- [ ] Timeline entries are reproducible from audit/events (a test rebuilds the timeline from audit rows and compares).
- [x] Respects location scoping (M2-LOC-03) when enabled (asset history 404 outside the scope; a person's timeline shows only in-scope assets, ED-26).

#### M2-LIFE-07 - Check-out/in/transfer UI
Size: L - Owner: Both - Deps: M2-LIFE-04, M2-USR-02, M2-FILE-04
Status: done (M2 wave 1) - check-out / check-in / transfer dialogs on asset detail, the list (bulk) and the person page, with condition, status after, photos, 409/412 refresh path and a History tab fed by the server timeline; the tenant default for the expected return is deferred to M2-LIFE-09.
- [ ] Actions on asset detail and from list selection (bulk check-out to one person); dialogs for assignee, expected return (with tenant default), notes, photo on check-in.
- [ ] Optimistic-concurrency conflicts (409/412) show a clear refresh path.
- [ ] History tab on the asset detail page and on person pages; flows work at 375 px.

#### M2-LIFE-08 - Keyboard-wedge scanner and manual tag entry
Size: M - Owner: Both - Deps: M2-TAG-01, M1-WEB-04
Status: partial (M2 wave 1) - global scan panel and manual entry resolve a label URL, label code, asset tag or exact serial (`match_type`), batch mode, mocks and real stack; the founder test with the real USB scanner (F-02) is still open.
- [ ] A global "Scan or type tag" input (focus shortcut) accepts Enter-terminated input from USB/Bluetooth keyboard-wedge scanners, resolves tag, serial or scan-URL via `scan/resolve`, and opens the asset or offers check-out/in.
- [ ] A "batch mode" keeps focus for repeated scans (check-in many, check-out many to one person).
- [ ] Founder tests with the real USB scanner (F-02) and accepts speed and error feedback.

### E2.3 Files and attachments

#### M2-FILE-01 - Storage adapter and attachments
Size: L - Owner: Claude - Deps: M1-PLAT-06, M1-PLAT-08
Status: done (M2 wave 1) - `StorageAdapter` (S3 / MinIO and local filesystem), presigned PUT / GET, per-tier caps with an organisation override (`/v1/settings/files`), allow-list, isolation tests; ADR 0006.
- [ ] `StorageAdapter` interface with S3-compatible (MinIO in dev) and local-filesystem implementations (both required; the latter is the Self-hosted fallback).
- [ ] Presigned PUT with size and content-type conditions; keys `t/<tenant_id>/<yyyy>/<uuid>`; `attachment` tenant table (polymorphic target, mime, size, checksum, `scan_status`); presigned GET only when `scan_status = clean` and short-lived.
- [ ] Type allow-list (images, PDF, office formats, CSV) and size caps configurable per tenant tier.
- [ ] Isolation test: tenant A cannot presign or fetch tenant B's attachment ids or keys.

#### M2-FILE-02 - Virus scanning
Size: M - Owner: Claude - Deps: M2-FILE-01
Status: done (M2 wave 1) - ClamAV (`clamd` INSTREAM) is a default Compose service (not a profile); `SCAN_REQUIRED=false` marks files clean with a warning event; scan jobs, sweep, EICAR test against the real ClamAV.
- [ ] Worker job streams new objects to ClamAV (`clamd` INSTREAM); `clean` flips status and enqueues thumbnailing; `infected` deletes the object, audits and notifies the uploader.
- [ ] Scheduler sweep handles uploads whose completion call never arrived; scan status is visible in the API.
- [ ] `scan` Compose profile runs ClamAV; with the profile off, behaviour is configurable (`SCAN_REQUIRED=false` marks clean with a warning event) and documented.
- [ ] Test uses the EICAR test string.

#### M2-FILE-03 - Thumbnails, model images and EXIF handling
Size: M - Owner: Claude - Deps: M2-FILE-02
Status: done (M2 wave 1) - sharp thumbnails (re-encoded WebP), optional EXIF stripping of the original, `image_attachment_id` on assets and models, inline images and attachment downloads for everything else.
- [ ] Server-side thumbnail generation (sharp) in the worker, re-encoding images (neutralises payloads); optional per-tenant EXIF stripping.
- [ ] Model image and asset photo fields on `asset_model` and `asset` (primary image) wired to attachments.
- [ ] Non-image downloads are served with `Content-Disposition: attachment`; a cookie-less file host setting is supported.

#### M2-FILE-04 - Attachments UI component
Size: M - Owner: Both - Deps: M2-FILE-03, M1-WEB-02
Status: done (M2 wave 1) - reusable attachments panel and upload slot (progress, scan state, delete with confirmation, the server's message on rejection, the organisation's size cap read from `/v1/settings/files`); used on assets, people, locations and the custody dialogs.
- [ ] Reusable upload/list/preview component (drag-drop, progress, scan-pending state, delete with confirmation) used on asset, repair and check-in dialogs.
- [ ] Rejected types/sizes show the server's problem message.

#### M2-FILE-05 - A deleted file leaves the storage
Size: S - Owner: Claude - Deps: M2-FILE-01, M1-PLAT-06
Status: done (v0.2.14, ED-43, migration 0200; founder decision 2026-11-30: no grace period) - `DELETE /v1/attachments/{id}` keeps the row as history and queues `attachment.purge` in the same transaction; the worker deletes the object and its thumbnail after the commit and stamps `purged_at`; the attachment sweep purges older deletes (backfill), rejected and abandoned uploads and the import retention purge's file. Closes the ADR 0006 follow-up "purging objects of long-archived attachments".
- [x] The object and thumbnail of a deleted attachment are removed from S3/MinIO and the local driver after the commit; the row stays archived with its audit trail.
- [x] Idempotent (a missing object is success, a replay does nothing), retried on storage errors, only tenant-prefixed keys of the job's own tenant.
- [x] Attachments archived before the release are purged by the sweep, per tenant, in batches.

### E2.4 Accessories and consumables

#### M2-ACC-01 - Accessories
Size: L - Owner: Claude - Deps: M2-LIFE-01, M1-REG-01
Status: done (M2 wave 2, ADR 0008; integrated) - migration 0080, `/v1/accessories` with check-out and partial returns on `app.assignment`, derived availability, label codes for scan resolve; an asset that still holds accessory units cannot be archived or disposed of (409 with the usage); the screens are M2-ACC-04.
- [ ] `accessory` table (category kind=accessory, total quantity, minimum quantity, location, purchase info); checkout/checkin of N units to a person, location or asset using `assignment.quantity`; remaining quantity derived transactionally.
- [ ] Over-checkout is refused (409); concurrent checkouts never exceed stock (test).
- [ ] Audit and events; list API shows total, checked out, available.

#### M2-ACC-02 - Consumables
Size: L - Owner: Claude - Deps: M1-REG-01, M2-LOC-01
Status: done (M2 wave 2, ADR 0008; integrated) - `/v1/consumables`, append-only ledger with a trigger-maintained balance, `GET /v1/people/{id}/stock-movements`; per-location stock is not built (one home location per consumable).
- [ ] `consumable` and append-only `stock_movement` ledger (receive, consume, adjust) with actor, note, optional assignee; on-hand quantity derived from the ledger and protected by a non-negative CHECK.
- [ ] Minimum-stock threshold per consumable; consume log queryable per consumable and per person.
- [ ] Concurrent consumes cannot drive stock negative (test).

#### M2-ACC-03 - Minimum-stock alerts
Size: S - Owner: Claude - Deps: M2-ACC-02, M2-NOT-01
Status: done (M2 wave 2, integrated) - the events `consumable.low_stock` {consumableId, movementId?} and `accessory.low_stock` {accessoryId, assignmentId?} (ids only, once per crossing, re-armed on restock) notify the stock managers (holders of `consumable:manage` / `accessory:manage`, or the roles an administrator picks) in-app and by email (digest by default); the notification links to the stock item. Covered by an API e2e (a real issue below the minimum) and the real-stack e2e (bell and Mailpit). The event types are `consumable.low_stock` / `accessory.low_stock`, not the placeholder `stock.low` of the criterion.
- [ ] Crossing below minimum emits `stock.low` once per crossing (not per movement); the notification goes to subscribed roles in-app and by email, and is folded into the daily digest.

#### M2-ACC-04 - Accessories and consumables UI
Size: L - Owner: Both - Deps: M2-ACC-01, M2-ACC-02, M2-USR-02
Status: done (M2 wave 2) - `/stock` (accessories and consumables, low-stock filter), `/stock/view`, check-out / check-in with quantities, receive / issue / return / adjust (note required), movement history, holders from `Assignment.target_name`; axe in light and dark, mock and real-stack e2e.
- [ ] List/detail/create/edit for both; quantity-aware checkout/checkin and consume/receive/adjust dialogs; movement history.
- [ ] Low-stock indicators and filter; usable at 375 px.

#### M2-ACC-05 - Accessory and consumable categories on screen
Size: S - Owner: Claude - Deps: M2-ACC-04, M1-WEB-08
Status: done (v0.2.14, ED-43; founder report 2026-11-30: accessory and consumable categories could not be created) - Settings > Categories with a Kind on create, a Kind column and filter, archive with the usage of the category's own kind, **Restore** (`POST /v1/categories/{id}/restore`); **New category** in the accessory and consumable form; asset pickers stay asset-only.
- [x] A catalogue manager creates, renames, archives and restores categories of every kind; the kind is fixed after creation.
- [x] The accessory and consumable form can create a category of its kind without leaving the form; its empty hint is true and links to Settings > Categories.
- [x] Custom fields and tag prefixes are offered for asset categories only.

### E2.5 Loaner pool

Modelled with the existing asset and assignment tables; no new entity (plan 5.3).

#### M2-LOAN-01 - Loaner pool model and defaults
Size: M - Owner: Both - Deps: M2-LIFE-02
Status: API done (2026-11-24, ADR 0011, ED-20, ED-21, migration 0120, contract tag Loaners): pools with rules, membership (single and bulk), the `loaner_pool_id` / `in_loaner_pool` asset filters, extension, the tenant custody settings. Pool admin screens (Loaners > Pools) done. All released in v0.2.5. Loan length (ED-24, migration 0140): request, else the pool's optional `default_loan_days`, else the organisation default, else 7 days, cut to the pool's `max_loan_days`; the reminder lead time is the tenant setting `loan_reminder_days`. Per-pool `email_borrowers_without_login` (default: every kind except students). "Next available" is the device idle the longest. Founder vocabulary (2026-11-24): no new fields, student ID = employee ref, homeroom = department or room, device / cart number = asset tag or custom field (documented in getting-started.md).
- [x] An asset can belong to the loaner pool (flag or pool membership defined by ADR; filterable and bulk-assignable); tenant settings: default loan length, maximum loan length, reminder lead time.
- [x] Loaner check-out applies the default due date automatically; extending a loan is a logged action.
- [x] Founder confirms the K-12 workflow vocabulary (borrower, homeroom, device number) so UI labels match: confirmed 2026-11-24, mapped onto existing fields (ED-24).

#### M2-LOAN-02 - Quick loaner flows (web)
Size: M - Owner: Both - Deps: M2-LOAN-01, M2-LIFE-08
Status: done (v0.2.5, 2026-11-24, ADR 0011): API: `POST /v1/loaner-pools/{id}/quick-checkout` (one borrower found by email or badge, many devices, per-item results, due date from the pool), `POST /v1/loans/return` (scan many, per-scan results, summary), both idempotent; covered by an API test that checks 10 devices out and in. Web: the loaner desk (`/loaners/desk`) with the mock Playwright script (10 devices out and in) and a real-stack script (3 out, 3 back). Since v0.2.7 (ED-29) the desk has "Lend next available device" (lends the device the pool picked and shows its tag) and a device In repair, Broken or Retired is refused when scanned, naming its status.
- [x] Quick check-out screen: scan/type person, scan device(s), confirm; due date defaults; multiple devices per borrower supported.
- [x] Bulk check-in screen: scan many devices in a row with per-scan success/failure feedback and a summary.
- [x] Covered by a Playwright script that checks 10 devices out and in.

#### M2-LOAN-03 - Overdue alerts
Size: M - Owner: Claude - Deps: M2-LOAN-01, M2-NOT-01, M1-PLAT-07
Status: done (2026-11-24, ADR 0011, ED-21): queue `loan.alerts` (daily per tenant), ledger `app.loan_alert`, subscriptions for `loan.overdue` and `loan.due_soon`; the tenant day is UTC (no tenant time zone yet). Recipients are the borrower when they have a login (a person without a login cannot be notified) and the pool owner or the `loaner:manage` holders; only loans of loaner pools are alerted.
- [x] Scheduler job (per tenant, daily, singleton-keyed) detects overdue loans and emits `loan.overdue` once per loan per day with escalating copy; due-soon reminder before expiry.
- [x] Recipients configurable (borrower if they have an email, manager, pool owner); in-app plus email; opt-out per user preference.
- [x] Test advances the clock and asserts exactly one notification per overdue loan per day.

#### M2-LOAN-04 - Loaner dashboard page
Size: S - Owner: Both - Deps: M2-LOAN-02
Status: done (v0.2.5, 2026-11-24, ADR 0011): API: `GET /v1/loaners/dashboard` (per-pool and total counts, recent activity) and the lists behind each count (`GET /v1/loans`, `GET /v1/loaner-pools/{id}/members?available=true`). Web: the dashboard page (`/loaners`). Since v0.2.7 (ED-29) the loaner overview says "Overdue loans" to tell it from the dashboard's "Overdue check-outs".
- [x] Page showing pool size, available, out, overdue and due today, with click-through lists.

### E2.6 Repair log

#### M2-MNT-01 - Repair and maintenance records
Size: L - Owner: Claude - Deps: M1-REG-05, M2-FILE-01
Status: done (2026-11-19, ADR 0009, contract tag Repairs; screens in M2-MNT-02). Forcing a checked-out asset into repair needs `force_checkin`, a note, an in-repair status and `asset:checkin`.
- [ ] `maintenance_record` tenant table: asset, opened/closed dates, type (repair, maintenance, inspection note), description, cost (minor units + currency), vendor, status open/closed, attachments.
- [ ] Opening a repair optionally moves the asset to an in-repair status (and blocks check-out); closing restores a chosen status; both write history, audit and events.
- [ ] CRUD API and filters (open, by asset, by vendor, date range); total repair cost per asset exposed.
- [ ] A checked-out asset goes to repair through check-in first, or through an explicit "force with note" permission (documented).

#### M2-MNT-02 - Repair log UI
Size: M - Owner: Both - Deps: M2-MNT-01, M2-FILE-04
Status: done (M2 wave 2) - `/repairs` (open repairs list), the Repairs tab on the asset page with the cost total from `GET /v1/assets/{id}/repair-summary`, open / complete dialogs with status restore; mock and real-stack e2e. Not in the UI: `force_checkin` / `force_note` (the API explanation is shown for a checked-out asset).
- [ ] Repair tab on the asset page; "open repairs" list screen; cost totals; attachment support.

### E2.7 Codes and labels

#### M2-TAG-01 - Public code and scan resolve
Size: M - Owner: Claude - Deps: M1-REG-05, M1-REG-08
- [ ] Each asset gets an opaque, non-guessable `public_code` (short, URL-safe, unique per tenant) generated at creation and backfilled for existing assets.
- [ ] Label QR encodes `<PUBLIC_URL>/s/<public_code>` (no internal ids); Code128 encodes the human tag; `GET /v1/scan/resolve?code=` resolves either form and returns the asset card with allowed actions for the caller.
- [ ] Web route `/s/<code>` (static export, client-side) sends logged-out users to login first and reveals nothing; after login it opens the asset.
- [ ] p95 < 150 ms on the 50k dataset; unknown or out-of-scope codes return 404.

#### M2-TAG-02 - Label rendering worker
Size: L - Owner: Claude - Deps: M2-TAG-01, M2-FILE-01
Status: done (M2 wave 2, ADR 0007) - `POST /v1/labels/batches` (explicit ids or the list filter, template, start position, copies, QR and/or Code128, fields, optional logo) queues `label.render`; the worker renders the PDF with pdfkit + bwip-js, stores it through the StorageAdapter and emits `label.batch.ready` (or `label.batch.failed`); polling and presigned download on `GET /v1/labels/batches/{id}`; six fixed templates (the three asked for plus Avery 5163, A4 24-up and a 50 x 25 mm page) with calibration offsets (`PATCH /v1/labels/templates/{id}`). 500 labels render in about 2 s; sampled pages are rasterised and every QR and Code128 decoded back in the tests. The PDF is kept on `label_batch` (7 days), not in `attachment` (ADR 0007 section 3). Open: die-line geometry is unverified until M2-TAG-04.
- [ ] Worker job renders QR and Code128 (bwip-js or equivalent) into PDF sheets with fixed templates (at least Avery 5160 Letter 30-up, A4 3x8, and a single-label 2x1 inch page for thermal/roll printers), with per-template offset calibration values.
- [ ] Label content: tag, asset name, organisation name, optional logo; text auto-shrinks to fit.
- [ ] A 500-label job completes under 30 s and is written as an attachment (tenant-scoped, short-lived download).
- [ ] The template editor is explicitly out (v1.1); templates are code/config constants with tests that snapshot-compare geometry.

#### M2-TAG-03 - Label generation UI
Size: M - Owner: Both - Deps: M2-TAG-02, M1-WEB-07
Status: done (M2 wave 2) - the print dialog on the assets list (selection or current filter): template, start position, QR / Code128 and fields; asynchronous: POST 202, polling, presigned download, failed and expired states, and a notification when the batch is ready or failed. Open: copies, outlines and logo are API-only so far; the per-asset reprint history is the `label_printed` history event.
- [ ] Select assets in the list (or a saved filter), choose template and start position on a partly used sheet, generate; progress and download.
- [ ] Reprint history per asset (who printed when).

#### M2-TAG-04 - Print and scan calibration (founder)
Size: S - Owner: Founder - Deps: M2-TAG-03, F-02
- [ ] Founder prints each template on real label stock; geometry is within 1 mm of the die lines or calibration values are reported back to Claude.
- [ ] Printed labels scan with a USB scanner, an iPhone camera and an Android camera (QR opens `/s/<code>`; Code128 scans into the keyboard-wedge input).

### E2.8 CSV import with dry run

#### M2-IMP-01 - Import framework
Size: L - Owner: Claude - Deps: M2-FILE-01, M1-PLAT-06, M1-REG-05
Status: done (v0.2.5, 2026-11-24; M2 wave 3, ADR 0010, ED-18; API side) - tables `import_job`, `import_row` (one row per file row, both phases, before-image included) and `import_template` (migration 0110); states draft, uploaded, analyzing, analyzed, mapped, dry_running, dry_run_done, committing, completed, failed, cancelled; writes only through the assets facade and the people, location, department, catalogue and custody services, audit entries carry `meta.import_job_id`; quotas `IMPORT_MAX_ROWS` (100,000) and `IMPORT_MAX_CONCURRENT` (2, `429 import-quota-exceeded`), `bulk` queue class; polling `GET /v1/imports/{id}` (state, progress, counts); one worker job per batch with the cursor on the job, so a step that dies rolls back whole and is retried: tests roll a batch back mid-way and finish it with no duplicates, and the worker container was SIGKILLed during a 100,000-row commit on the compose stack: the import resumed and ended with exactly 100,000 assets. Retention of old `import_row` data: done (ED-25, `IMPORT_ROW_RETENTION_DAYS`, 30 days, migration 0141); the sweep's six-hour give-up is tested with an injected clock. The wizard (M2-IMP-08): done.
- [x] `import_job` and `import_row` tenant tables (state machine: uploaded, analyzed, mapped, dry_run_done, committing, completed, failed, cancelled); rows keep raw values, mapped values, outcome, error, created ids and before-image (recorded now so v1.1 undo needs no migration).
- [x] Writes go only through registry/people/location facades so validation, audit and events are never bypassed; each commit batch audit entry carries the `import_job_id`.
- [x] Per-tenant import quotas (rows, concurrent jobs) and the low-priority `bulk` queue class; status polling endpoint with counts.
- [x] Jobs are resumable after a worker restart (test kills the worker mid-batch).

#### M2-IMP-02 - File parsing and analysis
Size: M - Owner: Claude - Deps: M2-IMP-01
Status: done (v0.2.5, 2026-11-24; M2 wave 3, ADR 0010) - own streaming CSV reader (BOM, UTF-8 / UTF-16 / Windows-1252 detection, delimiter sniffing, quoted newlines, blank lines, line numbers in errors), XLSX through `yauzl` + `saxes` over a temporary file (shared strings after the sheets, styled dates, hidden sheets, zip-bomb caps; libraries compared in ADR 0010), header-row detection, per-column profile (distinct, blanks, duplicates, type, date order, samples) and 50 sample rows; uploads of kind `import_file` may be UTF-16 or Windows-1252 CSV; the file goes through the attachments / ClamAV pipeline first. Measured: 100,000 CSV rows analysed and stored in about 14 s on the compose stack; a 100,000-row XLSX (5 MB zipped, 70 MB of sheet XML) is read in 1.5 s with 49 MB of heap growth.
- [x] Streaming CSV and XLSX readers handle BOM, UTF-8/UTF-16/Windows-1252 detection, delimiter sniffing, quoted newlines, empty trailing rows and 100,000-row files without loading the file into memory.
- [x] Analysis job stores headers, 50 sample rows and basic column statistics (distinct count, date/number detection).
- [x] Malformed files produce an actionable error (line number and reason), never a stack trace.

#### M2-IMP-03 - Column and value mapping
Size: L - Owner: Claude - Deps: M2-IMP-02, M1-REG-04
Status: done (v0.2.5, 2026-11-24; M2 wave 3; API side) - suggested mapping from synonyms (case- and punctuation-insensitive, custom fields by key or label, `cf:<key>` exports), editable through `PATCH /v1/imports/{id}`; value mapping per reference kind (`GET /v1/imports/{id}/values`: distinct values with counts and the matching record, entries `{id}` / `{create}` / `{skip}`), find-or-create versus must-exist per kind (category, manufacturer, model, location, department, vendor, person; status labels are never created); dates (ISO, month names, day/month with an explicit or inferred order; an ambiguous one is an error that says so), numbers and money (`1.234,50`, `1,234.50`, currency from column, symbol, option or tenant); saved templates per tenant (`/v1/import-templates`, applied by header text). AI-assisted mapping stays out (Could).
- [x] Heuristic suggestions (synonyms such as "Serial No", "S/N", "Service Tag"; case/punctuation-insensitive) map columns to core fields and category custom fields; the mapping is editable and can be saved as a named template per tenant.
- [x] Value mapping for status names to status labels, and a find-or-create vs must-exist policy per reference (category, manufacturer, model, location, person, vendor).
- [x] Date, number and currency parsing with a tenant locale hint and a preview of parsed values; ambiguous dates require an explicit format choice.
- [x] AI-assisted mapping is (Could) and out unless explicitly scheduled.

#### M2-IMP-04 - Validation and dry run
Size: L - Owner: Claude - Deps: M2-IMP-03
Status: done (v0.2.5, 2026-11-24; M2 wave 3, ADR 0010) - assets are validated by `AssetsFacade` in its `dryRun` mode (every check of the API, no write), people / locations / departments by their service inside a savepoint that is always rolled back; rows are classified create / update / skip / error with field + message, de-duplicated inside the file (first row wins) and against the registry with `on_match` skip / update / error; a test asserts that no registry table, audit row or event changes; counts, `errors_by_code`, `will_create` and the digest on the job; `GET /v1/imports/{id}/rows` and the formula-safe `errors.csv`. Since v0.2.7 (ED-29) rows that need a new category, model, location, department or person are rehearsed and rolled back like the others, so no row says "checked at commit" and the review says once what waits for the commit. Measured on the compose stack: dry run of 100,000 rows in 55 s with every reference present (109,000 rows/min; the target is 10 minutes), 72 s when every category, model and location is new.
The invariant: a dry run touches no registry data.
- [x] Every row is validated against the same rules as the API (including custom fields) and classified create / update / skip / error; de-duplication on serial and tag both within the file and against existing assets, with a configurable policy (skip, update, error).
- [x] A test asserts zero changes in registry tables (and no audit rows other than the import job's) after a dry run.
- [x] Preview shows counts by outcome, the first N rows per outcome and a downloadable error CSV with row numbers and messages.
- [x] A 100,000-row dry run completes in under 10 minutes on the CI perf runner.

#### M2-IMP-05 - Commit
Size: L - Owner: Claude - Deps: M2-IMP-04
Status: done (v0.2.5, 2026-11-24; M2 wave 3, ADR 0010) - batches of 1,000 rows, one transaction each, the batch in one savepoint and re-run row by row only when a row fails; failed rows are recorded; cancel between batches; idempotent and resumable (cursor on the job, results on the rows, `import.sweep`; `Idempotency-Key` required on commit); records edited after the dry run are left alone (`changed-since-dry-run`); `import.completed` reaches the requester in the bell and by e-mail with the counts (the error report is one click away on the import). Measured on the compose stack (worker container, PgBouncer, Postgres 18, a developer machine shared with another stack): **100,000 assets committed in 269 s = 22,300 rows/min** (target 10,000), list p95 20 ms idle versus 23 ms during the commit; in process 20,000 rows/min on the same machine. A recovery after a SIGKILLed worker took about seven minutes with the queue defaults of the day; the active job now expires after one minute.
- [x] Commit runs in batches of N rows, one short transaction per batch with the tenant context re-set each time; failed rows are recorded without aborting the job; the job can be cancelled between batches.
- [x] Idempotent and resumable: re-running commit after a crash does not create duplicates (keyed by row id and de-dupe keys).
- [x] Throughput at least 10,000 rows per minute on the CI perf runner; interactive p95 is unaffected in a mixed-load test.
- [x] Completion notification (in-app and email) with a summary and the error report.

#### M2-IMP-06 - Google Admin ChromeOS CSV template
Size: M - Owner: Both - Deps: M2-IMP-03, F-09
Status: partial (v0.2.5, M2 wave 3, ADR 0010; ED-29 changes in v0.2.7) - preset `google_admin_chromeos` (`GET /v1/imports/presets`, `preset_key` on create): serial, asset ID (tag), status (mapped to labels by state type), model, OS / platform / firmware versions, last sync, annotated user (person; the device is checked out to them), annotated location, notes, org unit path (location), MAC / ethernet MAC / IP, device id, boot mode, auto-update expiration; the Chromebook category and its custom fields are created with the import; matches by serial and updates, so a second import of the same file changes nothing (tested on a synthetic 48-device export in `apps/api/test/importer/fixtures`). Since v0.2.7 (ED-29) the org unit maps to the department (no locations are created) and Disabled / Deprovisioned devices become Retired; the real-stack run pins 48 rows, 16 Retired. Open: validation against the founder-supplied real export (F-09); the column set is a reconstruction of the Admin console export.
- [x] Downloadable template and a one-click mapping preset for the Google Admin device export: serial number, asset ID (to tag), annotated user (person lookup), annotated location and organisational unit (location), status (status label), model, OS version, last sync, MAC/IP optional (custom fields).
- [x] Created ChromeOS devices map to a "Chromebook" category with defined custom fields; re-importing the same file updates by serial and creates no duplicates.
- [ ] Validated against the founder-supplied real export (anonymised) with results recorded.

#### M2-IMP-07 - Generic templates (assets, people, locations)
Size: M - Owner: Claude - Deps: M2-IMP-03, M2-USR-01, M2-LOC-01
Status: done (v0.2.5, 2026-11-24; M2 wave 3; API side) - presets and downloadable CSV / XLSX templates with example rows and a data dictionary (second sheet of the workbook) for assets (with the tenant's custom fields), people, locations (paths `Site > Building > Room`, parents created from the path in any row order) and departments; a missing reference is a row error that says "create it first" or a warning, and the recommended order (locations, departments, people, assets) is in the template notes.
- [x] Downloadable CSV/XLSX templates with example rows and a data dictionary for assets, people and locations; the importer supports each entity type, including parent resolution for locations.
- [x] A recommended import order (locations, people, models, assets) is documented and surfaced as a warning when references are missing.

#### M2-IMP-08 - Import wizard UI
Size: L - Owner: Both - Deps: M2-IMP-05, M2-IMP-06, M1-WEB-02
Status: done (v0.2.5, 2026-11-24; M2 wave 3) - Assets > Import and Settings > Imports: type and file (CSV or XLSX), mapping (profile, confidence, date formats, saved templates), value mapping, dry run with filters and paging, commit with progress and cancel, results with the error report, resume from the list; mock Playwright (axe in light and dark) and a real-stack run of the Google Admin sample (dry run, commit, assets visible). Waiting for the founder's real-data run (M2-UX-01).
- [x] Steps: choose type and file, review mapping, dry-run preview, commit, results; progress bars from polling; leave and resume from an import list.
- [x] Error report download and a "fix and re-upload" loop; clear copy that dry run changes nothing.
- [ ] Founder runs the wizard on real data and accepts it in M2-UX-01.

#### M2-IMP-09 - Import test corpus and real-data trial
Size: M - Owner: Both - Deps: M2-IMP-05, F-09
Status: partial (corpus done 2026-11-26, ED-31; released in v0.2.8) - the corpus: 17 checked-in fixtures in `apps/api/test/importer/fixtures/corpus` (built by `corpus.ts`, byte-exact) run through upload, analysis, mapping, dry run and commit by `test/importer/corpus.e2e.test.ts`, and a generated messy file (`messyAssetCsv`) in `test/perf/import-corpus-scale.e2e.test.ts`, 2,000 rows in every e2e run and 100,000 in the nightly perf job (`PERF=1`). One message fixed (a value over a field's length limit), one gap logged (M2-IMP-10, `.txt` Unicode text refused at upload; done in v0.2.10). Before the trial, v0.2.10 (ED-40) fixed what the automated walk-through run saw in the import (AUDIT B.33, "seen, not changed"): rupee prices (`Rs.44000/-`, `Rs 44,000/-`, `INR 44000`; corpus file `rupee-prices.csv`, now 18 fixtures), uniqueness errors that name the field and the record, the value step's failing row count and category, a long reason that ran into the next column, and the amber banner on an unchanged re-import. v0.2.11 (ED-41) closed the one import item B.34 saw: a price column whose header names the currency ("Price (Rs)") now gives it to its plain numbers (shown and changeable beside the Purchase cost match, said once in the dry run; corpus file `price-rs-header.csv`, now 19 fixtures). **Real-file trial: deferred until the founder has the hardware (USB scanner, label stock, printer) and real files** (F-09, F-02; it is step 28 of the M2-UX-01 checklist); until then only synthetic data has been imported and the baseline time is open.
- [x] Corpus of messy fixtures (BOM, mixed encodings, duplicate serials, European decimals and dates, merged header rows, 100k rows) stored in the repo and run in CI.
- [ ] Founder-supplied real files imported end to end; defects are fixed or logged as stories; time from file to labelled assets is recorded as the baseline for the "100 labelled assets under 30 minutes" target.

#### M2-IMP-10 - Accept Excel "Unicode text" (.txt) and .tsv import files
Size: S - Owner: Claude - Deps: M2-IMP-02, M2-FILE-01
Status: done (v0.2.10, 2026-11-27, ED-40; ADR 0006 amended) - an `import_file` may be `.csv`, `.tsv` or `.txt`, declared `text/csv`, `text/plain` or `text/tab-separated-values`, and is stored and served as `text/csv` with the import-file CSV sniffing; other kinds keep `.csv` only and `text/plain` stays off the general allow-list; the wizard's picker is `.csv,.tsv,.txt,.xlsx` and its hint and guide 1 name the Excel save formats; the corpus case uploads `utf16le-unicode-text.txt` under its own name (and a `document` of that name is still refused). Found by the M2-IMP-09 corpus (ED-31). The importer reads UTF-16 LE tab-delimited text (Excel's "Unicode text" export, `.txt`) and `formatOf` accepts `.txt` / `.tsv`, but the attachment allow-list (ADR 0006, `files/content.ts`: `text/csv` with the `.csv` extension only) and the wizard's file picker (`accept=".csv,.xlsx"`) refuse the file before the importer sees it (`415 unsupported-media-type`); renaming it to `.csv` works today.
- [x] Attachments of kind `import_file` accept `.txt` and `.tsv` (declared `text/csv`, `text/plain` or `text/tab-separated-values`) with the same CSV sniffing; other kinds are unchanged.
- [x] The wizard's file step accepts them and declares a content type the API takes; guide 1 says which Excel save formats work.
- [x] The corpus case `utf16le-unicode-text.txt` is uploaded under its own name.

### E2.9 Notifications and saved views

#### M2-NOT-01 - Notification module
Size: L - Owner: Claude - Deps: M1-PLAT-05, M1-PLAT-09
Status: done (2026-11-19, ADR 0009; integrated): `NOTIFIER` port, outbox subscriber table (`notifications/subscriptions.ts`), preferences, rules, delivery log, daily digest. Wired to the real payloads: `attachment.infected`, `asset.checked_out`, `export.completed`, `consumable.low_stock`, `accessory.low_stock`, `label.batch.ready`, `label.batch.failed`; `loan.overdue` / `loan.due_soon` / `import.completed` have their type and text and need a subscription entry when their producers exist. Repairs write history events, not notifications. In-app texts are English only.
- [ ] `notification_rule` and `notification` tenant tables; outbox subscribers create in-app notifications and send email via `MailAdapter` through worker jobs; per-user preferences (immediate, daily digest, off) per event type.
- [ ] Throttling and de-duplication (one digest of 50 items, not 50 emails); a delivery log is visible to admins through the API.
- [ ] Event types registered by modules (`stock.low`, `loan.overdue`, `import.completed`, `attachment.infected`), localised templates (English).

#### M2-NOT-02 - Notification UI
Size: M - Owner: Both - Deps: M2-NOT-01, M1-WEB-04
Status: done (M2 wave 2) - bell with unread count (`/v1/notifications/unread-count`), list, mark read / all, preferences at Account > Notifications, the administrators' rules screen at Settings > Notifications; the delivery-log view is not built (API only).
- [ ] Notification bell with unread count, list, mark read/all; user preferences screen; admin delivery-log view.

#### M2-REG-01 - Saved views
Size: M - Owner: Both - Deps: M1-WEB-07
Status: done (2026-11-19, ADR 0009, tag Views; integrated) - the assets list saves, renames, shares (`PUT /v1/saved-views/{id}/sharing`, needs `view:share`) and applies server-side views with If-Match.
- [ ] `saved_view` per user (filters, columns, sort), optionally shared tenant-wide with a `view:share` permission; API and UI to save, rename, delete and apply views on the asset list.
- [ ] Views referencing deleted fields/statuses degrade gracefully with a warning.

#### M2-REG-02 - List export to CSV
Size: M - Owner: Claude - Deps: M1-REG-07, M1-PLAT-06
Status: done (2026-11-19, ADR 0009, tag Exports; integrated) - export of assets, people and locations from their lists (permission `export:run`), job, notification and short-lived download; the importer must call `stripFormulaGuard` on text cells for the round trip (the importer story owns that test).
- [ ] Any asset/people/location list (with current filters) can be exported to CSV through a worker job and a short-lived download; permission-gated and audited as a sensitive read.
- [ ] Exported files re-import cleanly through the importer (round-trip test).

### E2.10 Quality, docs and acceptance

#### M2-SEC-01 - Isolation harness extension
Size: M - Owner: Claude - Deps: M1-TEN-05, all new M2 tables
Status: done (v0.2.7, 2026-11-25, ED-28, migration 0170) - auto-discovery: the schema lint reads the catalogue (rule 8 now also requires `tenant_id` paired with `tenant_id`, with a failing fixture), the route replay and the scoped replay fail on an unregistered route (checked with a temporary dummy route, not committed), and the route replay now probes from the catalogue every tenant table (B sees none of A's rows, A all of its own: the 43 tenant tables of schema app; the fixtures also give A a row in the 12 tenant-keyed identity tables, so their keys are probed) and every foreign key between tenant tables (84 keys; a row re-pointed at a record that exists only in another tenant is refused with 23503, plus a control that reports an unenforced key) (`test/isolation/catalogue-probes.ts`). Named cross-tenant inserts for an assignment, a loan, a loan alert, a repair, an import row, an import, pool memberships, a pool owner and attachments (`loaners-isolation.e2e.test.ts`, also the loaner tables' RLS). Found and fixed: the polymorphic attachment owner was checked by the API only; a trigger now refuses an owner of another tenant (23503, also for the owner role and a superuser). Storage: every object-key column must carry the tenant-prefix CHECK (found by name in the catalogue), all keys of both tenants are under their prefix, and tampered label PDF, export file and import upload URLs (another tenant's key, forged or truncated signature, junk) fail on the local and S3 drivers; fuzzed ids in the batch, export, attachment, import, rows and `errors.csv` routes are a 4xx (`storage-keys.e2e.test.ts`). Import rows, loans and notifications invisible across tenants (catalogue probe, loaner file, wave-2 file). Job payload lint: the e2e in-memory queue applies the pg-boss adapter's lint (`assertEnqueueable`), and `job-payloads.e2e.test.ts` runs the real producer of every catalogued queue (16: scheduler fan-out incl. import, export, label, attachment sweeps and loan alerts; attachment scan and thumbnail; label render; export run; import analyze and step; mail) and fails for a queue nobody produces. Everything runs direct and through PgBouncer with the `app_one` negative control. Also fixed: the root cause of the intermittent check-in 500 (partition DDL deadlocking with custody writes; ED-28).
- [x] Every new M2 table and route is auto-discovered by the schema lint and route-replay harness; a story cannot merge with an unregistered route.
- [x] Extra cases: composite FK blocks cross-tenant references (inserting an assignment that points at another tenant's asset fails), storage keys are tenant-prefixed and fuzzed IDs in file URLs fail, import rows and notifications are invisible across tenants, and the job payload lint covers the new job types.
- [x] Runs direct and through PgBouncer with the negative control; both green.

#### M2-SEC-02 - Upload and file-serving security
Size: M - Owner: Claude - Deps: M2-FILE-03
Status: done (M2 wave 1) - type sniffing against the declared type, SVG / HTML refused, signed file tokens for the local driver, downloads only for clean unchanged objects, scan-resolve enumeration throttle.
- [ ] Content sniffing rejects mismatched extension/mime; SVG and HTML uploads are blocked or served as downloads only; size caps are enforced server-side regardless of presign conditions.
- [ ] Fuzz tests on attachment URLs and keys; tests prove infected, pending and foreign-tenant attachments cannot be downloaded.
- [ ] Security headers on file responses are documented and tested.

#### M2-OPS-01 - Performance harness extension
Size: S - Owner: Claude - Deps: M1-CI-05, M2-IMP-05, M2-TAG-02
Status: done (v0.2.7, 2026-11-25) - in-process suites under `apps/api/test/perf`, enforced with `PERF=1` by the nightly `perf.yml` (a 10x sanity ceiling in the ordinary e2e run), results in `test-results/*.json` plus a job summary (`scripts/ci/perf-summary.mjs`). Already there and confirmed: check-out (custody) and scan resolve (lookup budget) in `registry-perf`, import commit throughput and the 100k-row dry run in `import-perf`, list / search / tag lookup on 2 x 50k. Added: the 500-label PDF (`labels-perf`, 5 renders, p95) and a location-scoped user (one site of about 18% and one room under 1% of the 50k tenant) for list, search, tag lookup and scan resolve (ED-26 predicate). Measured p95 on 2026-11-25 (PERF=1, compose Postgres 18, shared developer machine): check-out 26 ms, scan resolve 11 ms, tag lookup 10 ms, list 13 ms (worst list shape 216 ms), search 42-61 ms, scoped site list 44 / search 35 / lookup 17 / scan 17 ms, scoped room 21 / 25 / 20 / 21 ms, 500-label PDF 1.94 s, import commit 17,477 rows/min, dry run of 100k rows 46 s; table in `docs/engineering/ci.md` section 4. The scoped predicate is well inside budget; nothing to redesign.
- [x] Nightly job adds: check-out p95 < 300 ms, scan resolve p95 < 150 ms, 500-label PDF < 30 s, import commit throughput >= 10,000 rows/min, dry run of 100k rows < 10 min.

#### M2-DOC-01 - User guides (drafts)
Size: S - Owner: Claude - Deps: M2-IMP-08, M2-TAG-03, M2-LOAN-02
Status: done as drafts (v0.2.7, 2026-11-25): eight guides in `docs/guides/` (the five asked for plus location scoping, people and logins, and schools / K-12 mapping), an index, and 59 screenshots made from a fresh seeded stack by `docs/guides/tools/shoot.mjs` (how to run it: `docs/guides/tools/README.md`). All 59 screenshots were re-shot in the teal design with the console-style dashboard; the location-scoping guide covers Add access and Remove, and the guides describe the ED-29 fixes. Fixes found while writing them (ED-29, v0.2.7): next available loaner and refusal at scan, dry-run rehearsal of new references, Google Admin org unit to department and Disabled to Retired, People and Stock fit a 1280 px window, "Overdue check-outs" versus "Overdue loans". Review by the founder is part of M2-UX-01.
- [x] Task-based guides: import your spreadsheet, import from Google Admin, print and apply labels, run a loaner day, log a repair; each with screenshots generated from the seeded stack.

#### M2-AUTH-01 - Expose the MFA policy to the client
Size: S - Owner: Claude - Deps: M1-AUTH-04
Status: done (2026-11-19) - contract, API, client and the Security page ("Turn off" disabled with the explanation when the policy requires it); mock, unit and real-stack coverage.
Founder request (2026-11-18): the Security page cannot know up front whether the organisation enforces two-step verification, so "Turn off" is always shown and only explains the policy after a 403 `mfa-required-by-policy`.
- [ ] `GET /v1/auth/me` returns `mfa_policy: { required: boolean, scope: 'off' | 'admins' | 'all' }` for the current user (contract, generator, API, generated client).
- [ ] Security page shows "Turn off" disabled with the explanation when `required` is true; the 403 path stays as a fallback.
- [ ] Mocks mirror the real API; unit, mock e2e and real-stack tests cover enforced and not-enforced users.

#### M2-UX-01 - M2 founder acceptance walk-through
Size: S - Owner: Founder - Deps: all M2 stories
Status: open, **deferred until the founder has the hardware (USB scanner, label stock, printer) and real files** (2026-11-27) - all M2 features are built and released (v0.2.12); only the founder's five steps remain: 17 (USB scanner), 19 (real label stock and printer), 28 (real files, M2-IMP-09), 37 on a real second device, and the wrap-up. The founder acceptance walk-through; needs M2-IMP-09 (real files, F-09) and the hardware of M2-TAG-04 (F-02). The guides (M2-DOC-01) are reviewed in it. The checklist to follow, 45 steps with the exit-criteria map: [docs/acceptance/m2-walkthrough.md](acceptance/m2-walkthrough.md). The gaps the preparation run found (no lost / found / dispose screens, no bulk move, the Settings placeholder, guide and doc differences, Open PDF) were closed in v0.2.8 and the checklist updated (ED-32). An automated run of the checklist on 0.2.8 (2026-11-26; 33 OK, 12 Not OK; step 28 with substitute files) found eight app bugs (saved view after Clear all filters, Print labels for the new assets, raw "too_big", unknown person imported, Match values versus dry run, duplicate serial with a new tag, "Bought From" suggested as a date, a "TOTAL ITEMS" line as an error) and the scan focus after a scan; all fixed in v0.2.9 (ED-34 to ED-39, two founder decisions), and the checklist and guides corrected where they were wrong (AUDIT B.33). The import polish of v0.2.10 (ED-40, AUDIT B.34) updated steps 25, 28, 38 and 39; the price-column currency of v0.2.11 (ED-41, AUDIT B.35) steps 28 and 38. Steps 17, 19 and 28 (and 37 on a real device) still need the founder's hardware and files.
- [ ] Founder completes the exit-criteria script (items 1 to 8) on the Compose stack with real data and real hardware.
- [ ] UX change requests are logged as stories; the founder rates import and check-out speed against the "30 minutes to 100 labelled assets" target.


### E2.11 Deferred from wave 1 integration

Found while integrating locations, people, custody and files; each was judged bigger than an integration fix.

#### M2-LIFE-09 - Tenant default for the expected return
Size: S - Owner: Both - Deps: M2-LIFE-07 - Priority: Should
Deferred from wave 1 integration. The check-out dialog leaves the expected return empty; schools want "end of term" or "+14 days" pre-filled.
Status: done (v0.2.5, 2026-11-24, ED-21): `GET/PUT /v1/settings/custody` with `default_expected_return_days` and `loan_reminder_days`; the check-out and transfer dialogs pre-fill it (released in v0.2.5); a loaner pool without its own loan length takes it too (ED-24).
- [x] Organisation setting (`GET/PUT /v1/settings/custody`) with a default number of days (or none); `catalog:manage` (the catalogue permission; `catalog:write` does not exist) to change it; ETag and audit like the other settings.
- [x] The check-out and transfer dialogs pre-fill the expected return from it; the API itself never applies a default silently (it does not: a check-out without a date stays open-ended, tested).

#### M2-REG-03 - Sort the asset list by location, assignee and due date
Size: M - Owner: Both - Deps: M2-LOC-02, M2-LIFE-01 - Priority: Should
Deferred from wave 1 integration. The list sorts by columns of the asset row only.
Status: done (2026-11-24, ED-22) - the three keys sort with empty values last in both directions through an extra leading `<key>.null` cursor term; the sort is computed on narrow rows (index-only scan of the existing partial indexes, then a top-N heapsort, then the page of ids is joined back), p95 between 40 and 85 ms on 50,000 assets with about 20,000 open assignments, budget 500 ms (numbers in ED-22).
- [x] `sort` accepts `location`, `assignee` and `due` with keyset paging (stable ordering, NULLs last, see ADR 0005 and ED-22); documented in the contract.
- [x] The asset table headers for the three columns become sortable; perf budget unchanged (measured on 50,000 assets per tenant, two tenants; 100k in one tenant is about double: the sorts are linear in the tenant's assets).

#### M2-USR-03 - Link and unlink a person and a login account
Size: M - Owner: Both - Deps: M2-USR-01, M2-USR-02 - Priority: Should
Deferred from wave 1 integration. People are linked to a login by e-mail when the account is created; an Admin cannot link or unlink by hand.
Status: done (2026-11-24, ED-22) - linking replaces the system-made placeholder person of the login (archived, history kept); unlinking leaves the person as it is and gives the login a new placeholder; the Users page got a Person column and the same actions. Follow-up in v0.2.8 (ED-33, founder report): the login's own automatic record cannot be unlinked (409; `Person.is_login_placeholder`, a **Login's own record** badge, no Unlink button), and the unlink message says where the login went.
- [x] `POST /v1/people/{id}/link-user` and `DELETE /v1/people/{id}/link-user` (Admin only, audited, one person per login account, 409 when taken).
- [x] The person page offers "Link to a login" and "Unlink" (and Settings -> Users "Link to a person" / "Unlink person"); mock, unit and real-stack tests.

#### M2-UX-02 - Undo toast after a custody action
Size: S - Owner: Both - Deps: M2-LIFE-07 - Priority: Could
Deferred from wave 1 integration. A mistaken check-out needs a second dialog today.
Status: done (2026-11-24, ED-23) - one server operation `POST /v1/assets/{id}/undo-custody` performs the inverse action atomically, guarded by the ETag of the action; single and bulk actions of the custody dialog.
- [x] After check-out, check-in or transfer the success toast offers "Undo" for 10 seconds, implemented as the inverse action (never a delete) so the history stays truthful.
- [x] Keyboard reachable (F8, then Tab), announced to screen readers, and refused with a clear message when the inverse is no longer valid (the asset changed meanwhile; the API answers 412 / 409 and the toast says so).

### E2.12 Founder requests 2026-11-24

#### M2-LOC-05 - Editing a location never fails without saying why
Size: M - Owner: Claude - Deps: M2-LOC-01, M2-LOC-04 - Priority: Must
Status: done - Founder request 2026-11-24 ("location edit for a site: an error at edit time, none later"). Root cause and rules: ED-16.
- [x] Every edit path replayed against the real stack and the web UI (name, kind including site/building/room with children and assets, parent, move under a descendant, duplicate name, stale ETag, archived location, ETag right after a create, each role): none answers 5xx; each answers a documented problem.
- [x] `kind` stays freely editable; no rule ties `kind` to the parent or the children (documented in ED-16).
- [x] A problem on a value inside an object (`/address/country`) is shown on its own field with the limit, nothing is sent when a limit is broken, a problem without a field is listed in the banner, a `412` offers "Reload latest"; the address is kept when the type changes and `line2` is no longer dropped.
- [x] `address.country` is exactly two letters, stored upper-case (contract pattern).
- [x] Regression tests: API e2e (`locations.e2e.test.ts`, every scenario), web unit (`form-dialog.test.tsx`, `locations-screen.test.tsx`), real-stack e2e (`e2e-real/locations-departments.spec.ts`).

#### M2-ORG-01 - Managed departments (data and API)
Size: L - Owner: Claude - Deps: M2-USR-01, M2-REG-01 - Priority: Must
Status: done - Founder request 2026-11-24 ("free text causes mistakes"). Decision: ED-17; migration 0100.
- [x] `app.department` tenant table (name unique among live rows ignoring case, optional code / description / manager person, archive), RLS and composite FKs; isolation covered by the route-replay test.
- [x] `person.department_id` and optional `asset.department_id` (owning / cost-centre department next to the location); the free-text column is deprecated and unused, kept one release; existing text becomes departments (deduplicated per tenant) in the same migration, versions of the people unchanged.
- [x] `/v1/departments` list (search, counts of people and assets), create, get, patch with If-Match, archive: `409` with `usage` while people or assets reference it, `reassign_to` merges; `department_id` filter on people and assets, `expand=department`, bulk edit and clone carry it; CSV exports include the department name.
- [x] Permissions `department:read` (every role) and `department:manage` (Asset manager, Administrator) through migration 0100 (existing tenants and `provision_tenant`); role-matrix, route-rules and route-replay cover every route.
- [x] Demo seed: IT, Science, Mathematics, Administration, Library, Facilities linked to the demo people and two thirds of the assets; idempotent, also topped up in tenants seeded earlier.

#### M2-ORG-02 - Departments UI
Size: M - Owner: Claude - Deps: M2-ORG-01, M2-USR-02 - Priority: Must
Status: done - Founder request 2026-11-24.
- [x] Settings -> Departments (list with counts, create, rename, archive with the usage message, merge into another department), read-only for roles without `department:manage`.
- [x] `DepartmentPicker` (type-ahead over name and code) on the person form, the asset form and the bulk edit; department column and filter on People and Assets; shown on both detail views; saved views carry the filter.
- [x] i18n, axe in light and dark, mocks that mirror the real API, mock and real-stack e2e (`e2e/departments.spec.ts`, `e2e-real/locations-departments.spec.ts`).

### E2.13 Model stock and receiving

Serialised items had no stock: "how many of this laptop are on the shelf" meant filtering the asset list by hand, and a delivery of 30 laptops meant 30 asset forms or an import. Accessories and consumables (E2.4) already had quantities and a minimum.

#### M2-REG-04 - Model stock and receiving
Size: L - Owner: Claude - Deps: M1-REG-02, M1-REG-03, M2-ACC-03, M2-NOT-01, M2-LOC-03, M2-TAG-03
Status: done (v0.2.12, 2026-11-30, ED-42; migration 0190; ADR 0005 and 0008 amended) - `GET /v1/model-stock` and `GET /v1/models/{id}/stock` (one grouped count over the new index `asset_model_stock_idx`, which replaces `asset_model_idx`), `AssetModel.min_in_stock`, `POST /v1/asset-receipts` and `/check`, the asset list and label filter `receipt_id`; triggers queue `asset_model.stock_changed` once per model and transaction and the outbox relay re-evaluates under the model's row lock (latch row `asset_model_stock_alert`); notification type **Low model stock**; the web app's **Models** tab under **Stock**, the model page, the receive form, **Minimum in stock** on Settings > Models, low models on the dashboard; guide 9. Measured p95 on 2 x 50,000 assets: 10 to 94 ms (budgets 300 / 150 ms); `perf-check.mjs` on the demo perf seed 58 ms. Verification: AUDIT B.36.
- [x] Every model shows its units by state: Total (every live unit, whatever its status) = In stock (state type `deployable`) + Assigned (`deployed`) + Not deployable (`undeployable`, `pending`, and a live asset retired by hand) + Lost; Archived (archived or disposed) apart. Each number opens the asset list with the same filter (`model_id`, `state_type`, `archived=only`) and equals that list's count (test).
- [x] The counts are one grouped SQL statement over an index (index-only scan, asserted by the perf suite); list and one model within budget on 2 x 50,000 assets (list p95 < 300 ms, one model < 150 ms; nightly entry `model-stock`).
- [x] A location-scoped user counts only the assets inside its scope; its `low_stock` flag compares the minimum with those counts (ED-26).
- [x] A minimum per model (`min_in_stock`: none, 0 = when none is left, up to 100,000) on Settings > Models and the model page (`catalog:manage`, If-Match). At or below it the model shows **Low stock**, is listed by `low_stock=true` and first in the dashboard's **Low stock** panel.
- [x] Crossing to the minimum notifies once (in-app, daily digest by default, role-configurable) the users who add assets (`asset:create`) for the whole organisation, never a location-scoped user; rising above it re-arms; a redelivered event notifies once. Every write path counts (asset create, delete, model, status and archive changes, a status label's state type, the minimum itself, a model created with a minimum), with one re-evaluation per model and transaction; setting the latch never changes the model's version.
- [x] Receive N units of one model in one request (`asset:create`, Idempotency-Key required, at most 500 serials): every unit or none, each with the next automatic tag, its own `created` history entry and `asset.created` event, the receipt audited once (`asset_receipt.created`); a retry with the same key creates nothing twice.
- [x] Repeated serials in the list (`duplicate`) and serials a live asset has (`serial-taken`, ED-35 words; "another asset" without its tag when it is outside a scoped user's scope) are refused, and `POST /v1/asset-receipts/check` says so without writing; a scoped user must give a location inside its scope.
- [x] The receive form: serial numbers one per line (a USB scanner's Enter adds a line), live checks, the limit stated, the Idempotency-Key kept for retries of the same content, "N assets created" with **Print labels for these assets** (label dialog filtered by `receipt_id`) and **View assets**; reachable from the model page, the Models tab and Assets.
- [x] Isolation: route replay and scoped replay cover the four routes, the receipt and the latch row; mock API parity; axe in light and dark; mock and real-stack e2e.

---

## 4. Milestone M3 - Expo mobile app (field flows)

**Goal.** A technician can walk a room with a phone: scan a label, see the asset, check it out/in or transfer it, photograph it, run a stocktake and log a repair, over the same REST API as the web app. Online-first: failed writes retry safely with the same `Idempotency-Key`; true offline is v2 (plan 6.5).

**Exit criteria (demoable outcome).** On a real iPhone (TestFlight internal) and a real Android phone (Play internal testing), pointed at the founder's Compose stack through a setup QR: scan a printed M2 label, check the device out to a person with a photo, kill the network mid-request and watch it complete exactly once after reconnect, run a 50-asset stocktake by continuous scanning and see the variance in the web app, and open a repair. The device test matrix (QR, Code128, DataMatrix on a low-end Android and an older iPhone) is recorded.

**Epics:** E3.1 App foundation and distribution (MOB, AUTH) - E3.2 Scanning and lookup (SCAN) - E3.3 Custody flows and retry queue (FLOW) - E3.4 Stocktake (STK) - E3.5 Quality and store readiness (QA, WEB). 22 stories.

**Not in M3:** push notifications (M6, Cloud only), store submission (M6), offline-first (v2), admin screens (web only), signature capture.

### E3.1 App foundation and distribution

- **M3-MOB-01** - Expo SDK 58 app scaffold in the monorepo. Size: L - Owner: Claude - Deps: M1-REPO-01, M1-PLAT-03
  - [x] `apps/mobile` builds and runs (in Expo Go, founder decision 2026-11-30; a development build comes with M3-MOB-02); uses `packages/api-client`, `packages/schemas` and `packages/ui-tokens`; React Native navigation, theming (light/dark) and an RN component kit consistent with the web tokens. (0.3.1, ED-44: expo-router, StyleSheet kit from `ui-tokens`)
  - [x] CI job `mobile`: typecheck, unit tests and the duplicate-React check (`pnpm why --depth=10 react-native` and `react` must each resolve to exactly one version); documented `nodeLinker: hoisted` fallback tried and recorded if isolated installs break a library. (0.3.1: job `mobile` in the CI gate, `check-single-react.mjs`; isolated install works, `hoisted` not needed)
  - [x] Minimum OS targets recorded (iOS 16.4+, Xcode 26.4 requirement noted); Node 22.13+ satisfied. (0.3.1, ED-44: iOS 16.4, Android 7 / API 24)
- **M3-MOB-02** - EAS build profiles and first internal builds. Size: M - Owner: Both - Deps: M3-MOB-01, F-06, F-07, F-08
  - [ ] EAS profiles `development`, `staging`, `production` with per-profile API base URL; signing credentials managed by EAS; builds triggered from CI on mobile-path changes.
  - [ ] First TestFlight (internal testers only; no Beta App Review needed) and Play internal-testing builds installed on the founder's phones.
  - [ ] Release checklist doc started (accounts, signing, listings, privacy forms) for M6.
- **M3-MOB-03** - Server URL onboarding, setup QR and MDM config. Size: M - Owner: Claude - Deps: M3-MOB-01, M1-PLAT-03
  - [x] First launch asks for a server URL or scans a setup QR (generated in the web admin); the app validates `/v1/health` and a version/capability endpoint and stores the URL. (0.3.1: `GET /v1/capabilities`; setup QR on Settings > Organisation)
  - [ ] MDM managed app configuration key (iOS AppConfig, Android managed configurations) pre-fills the URL; documented for Intune. (deferred: needs a development build, ED-44)
  - [x] Works for one store app serving both Cloud and Self-hosted servers; HTTPS required (HTTP only in development builds). (0.3.1: HTTP accepted only when `__DEV__`, i.e. Expo Go and development builds)
- **M3-AUTH-01** - Mobile authentication API. Size: L - Owner: Claude - Deps: M1-AUTH-03, M1-AUTH-04
  - [x] Authorization-code + PKCE flow against first-party auth (password + MFA) returning a short-lived access token (about 15 min) and a rotating refresh token stored hashed; reuse of a rotated token revokes the whole family. (0.3.1, ED-44, ADR 0012, migration 0210)
  - [x] Mobile devices appear in the same device/session list as browsers and can be revoked by user or admin; revoked or expired tokens are rejected with a distinguishable error. (0.3.1: `access-token-expired`, `device-signed-out`, `refresh-token-reused`)
  - [x] Auth security tests extended (refresh replay, PKCE downgrade, token binding to device id). (0.3.1: `test/auth/mobile-auth.e2e.test.ts`; route and scope replay with bearer tokens)
- **M3-MOB-04** - Login and token handling in the app. Size: M - Owner: Both - Deps: M3-AUTH-01, M3-MOB-03
  - [x] Login (password, TOTP) in the app; tokens only in `expo-secure-store`; automatic refresh; logout and revocation wipe tokens and every on-device cache. (0.3.1; plus recovery code and organisation choice)
  - [ ] Biometric unlock on resume is optional and off by default. (deferred to a later 0.3.x: Face ID needs a development build, ED-44)
- **M3-MOB-05** - App navigation, UI kit and role-aware home. Size: M - Owner: Both - Deps: M3-MOB-01, S0-DES-03
  - [x] Home with Scan, Check out, Check in, Stocktake, Repairs, Recent; items hidden per role (Technician/Auditor, Asset Manager, Viewer). (0.3.1: entries for the later flows say when they arrive; recent assets; 0.3.5: Stocktake active for `stocktake:manage`, never a Viewer, and **Continue the stocktake**, ED-52)
  - [ ] Accessible labels, dynamic type, 44 pt touch targets, safe-area handling; founder accepts look and feel in M3-QA-04. (0.3.1: labels, font scaling, 44/52 pt, safe areas done; founder acceptance pending)

### E3.2 Scanning and lookup

- **M3-SCAN-01** - Camera scanner component. Size: M - Owner: Claude - Deps: M3-MOB-01
  - [x] `expo-camera` scanning for QR, Code128 and DataMatrix with continuous mode, torch toggle, haptic/sound feedback, debounce of repeated reads and a manual-entry fallback. (0.3.2, ED-45: also Code39 and EAN-13; haptics only, no sound; a 2 s repeat window; continuous scan in Lookup mode, the other modes arrive with their flows)
  - [x] Permission denied/blocked flows have clear recovery UX. (0.3.2: explain and ask, ask again after a refusal, **Open settings** when blocked or restricted, **Enter tag manually** in every state)
  - [x] Scan-to-result time measured and logged for the beta comparison (M3-QA-04). (0.3.2: read to card on screen, the last 20 in memory, the Me tab and the Metro console)
- **M3-SCAN-02** - Scan resolve and asset card. Size: M - Owner: Claude - Deps: M3-SCAN-01, M2-TAG-01
  - [x] `scan/resolve` result shows asset summary, status, holder, location and the actions allowed for the caller's role; out-of-scope or unknown codes show "not found" without leaking existence. (0.3.2: the asset card, actions listed as coming in 0.3.3/0.3.4; no API change, ED-45)
  - [x] Both label forms work (QR URL and Code128 tag); scanning a label from another tenant shows not found. (0.3.2: live tests, both fetch variants; the founder's phone run is the 0.3.2 checklist)

### E3.3 Custody flows and retry queue

- **M3-FLOW-01** - Check-out, check-in and transfer. Size: L - Owner: Both - Deps: M3-SCAN-02, M2-LIFE-04
  - [x] Assignee picker with search (people API), expected return default, notes; check-in with target status, location and condition notes; transfer in one step. (0.3.3, ED-47: person with search and Recent, location or asset; return date from Settings > Organisation with chips; condition as the API models it, Poor and Damaged point to the repair log of 0.3.4)
  - [x] 409/412 conflicts (asset changed or already checked out) refresh the card and explain what happened. (0.3.3: the sheet reads the asset again and names the current holder; the card is read again when the sheet closes)
  - [ ] Server calls use `Idempotency-Key` and `If-Match`; verified against a staging API in an e2e (Maestro or Detox) script. (0.3.3: the calls use both, `Idempotency-Key` made when the sheet opens. No Maestro or Detox: both need a development build or a simulator, and the app is tested in Expo Go on the founder's phones only (ED-44). Instead: live tests of the app's own code against a fresh stack with both fetch variants (`live-custody.test.ts`, chaos proxy) and the real expo-router app walking Home > Check out > scan > sheet > Undo (`live-app.test.tsx`), plus the founder's 0.3.3 phone checklist. Left open until a device e2e runs, with the development build of M3-MOB-02)
- **M3-FLOW-02** - Photo capture and upload. Size: M - Owner: Claude - Deps: M3-FLOW-01, M2-FILE-01
  - [x] Camera/gallery capture, client-side downscale, presigned PUT upload with progress and retry, attached to check-out/in and repairs; scan-pending state handled. (0.3.3: check-out, check-in and transfer (1600 px JPEG 0.8, expo-file-system's native PUT, progress, retry, "being checked for viruses"); 0.3.4: logging and closing a repair, and the photo of a quick-created asset, ED-49, ED-50)
  - [x] Uploads survive app backgrounding; failures do not block the custody action when the photo is optional. (0.3.3: iOS background URL session; a killed app sends the photo again from the queue; a refused photo is left out with a note)
- **M3-FLOW-03** - Retry queue (online-first). Size: L - Owner: Claude - Deps: M3-FLOW-01
  - [x] Failed mutations (network error/timeout only, never 4xx) are persisted and replayed with the same `Idempotency-Key`, in order per asset, with a visible "pending" indicator and manual retry/discard. (0.3.3, ED-47: written before sending, body frozen, banner and queue list)
  - [x] Chaos tests: drop the connection after request send and before response, replay, assert exactly one assignment exists; app kill during queue drain resumes safely. (0.3.3: `live-custody.test.ts`, a proxy that forwards the check-out and kills the connection, or holds the answer while the app is killed; exactly one custody period and one check-out event, both fetch variants)
  - [x] Queue holds only the minimum payload and is wiped on logout/revocation. (0.3.3: ids, dates, the note, no token; wiped on sign-out, revocation on the web and "Use another server", live-tested)
- **M3-FLOW-04** - Loaner quick flows on mobile. Size: M - Owner: Both - Deps: M3-FLOW-03, M2-LOAN-02
  - [x] Scan person then scan devices to check out; scan devices to bulk check-in; due date defaults and overdue badge. (0.3.4, ED-49: Home's Loaner pool with the pools' Available / On loan / Overdue; the borrower by badge scan (badge number or email, the desk's lookup) or search; due date from the pool with chips; each scanned device lent at once with its result, In repair / Broken refused by status, the desk's words for not in this pool, already out, the limit; lend next available; bulk check-in by scan with lateness; open loans with Overdue badges; every loan and return through the retry queue, a dropped answer sent once (live chaos test))
- **M3-FLOW-05** - Repair log on mobile. Size: M - Owner: Claude - Deps: M3-FLOW-02, M2-MNT-01
  - [x] Open/close a repair from a scan with notes, cost and photos. (0.3.4, ED-49: Log a repair from the card or Home's Repairs, cost in the organisation's currency, the in-repair status, photos; Close repair with the repair's ETag, final cost, status after; the card's repairs; a checked-out asset is checked in first, the check-in leading to Log a repair)
- **M3-FLOW-06** - Quick-create from scan. Size: M - Owner: Both - Deps: M3-SCAN-02, M1-REG-05
  - [x] Scanning an unknown tag offers "create asset" with category/model pickers and photo; permission-gated (Asset Manager and above). (0.3.4, ED-50: only for asset:create; an Asset Tracker label (QR URL) is never adopted; the code becomes the tag, the serial or neither with a default from its shape; category, model, location, name; the photo uploaded after the create and set once clean (ED-46))

### E3.4 Stocktake

- **M3-STK-01** - Stocktake backend. Size: L - Owner: Claude - Deps: M2-LOC-02, M1-PLAT-02
  - [x] `stocktake` and `stocktake_item` tenant tables; sessions created by location (with sublocations) or saved filter, snapshotting the expected set; states open, in_progress, completed, cancelled. (0.3.5, ED-51, migration 0230: also by category or the intersection; archived, lost and checked-out-to-a-person assets not expected; at most 10,000; counts read from the items; composite FKs, FORCE RLS; `stocktake:read` / `stocktake:manage` for asset manager, technician and auditor, never a Viewer)
  - [x] Scan-confirm endpoint is idempotent; classifications: found, missing, unexpected (asset exists elsewhere), unknown (no match); multiple auditors can scan one session concurrently. (0.3.5: `Idempotency-Key` required; partial unique indexes, so a second scan by anyone is `duplicate: true` and never counts twice; out of scope looks unknown; manual marks; the scan throttle counted inside the request's transaction after the two-auditors test ran the pool dry)
  - [x] Complete step offers per-item resolution (mark lost, move to scanned location, ignore) with audit and history events; variance summary endpoint. (0.3.5: defaults for missing and unexpected plus per-item resolutions, each through the asset services in its own savepoint, a failing one recorded and listed; mark lost and move need `asset:update`; `GET .../variance`, items filters incl. `misplaced=true`, CSV export `stocktake_items`; performance budget met: 2,000-asset start 101 ms, 200 scans p95 27 ms)
  - [x] Isolation suite and route replay cover all new routes. (0.3.5: route replay and scoped replay over every stocktake route and both tables: another tenant's and another site's stocktakes, items and assets 404 or unknown, never leaked or changed)
- **M3-STK-02** - Mobile stocktake. Size: L - Owner: Both - Deps: M3-STK-01, M3-SCAN-01, M3-FLOW-03
  - [x] Pick a session, continuous scanning with running counts (found/remaining/unexpected), tap to inspect, sound/haptic feedback, resume after interruption. (0.3.5, ED-52: the sessions, a new stocktake of a place or saved filter, the scanner strip with haptics (no sound), "34 of 55 found", the **Last:** line opens the card, the unexpected sheet Move / Ignore / Flag, Finish with mark lost; the open session reopens after the app is killed. On a phone still to confirm: read rate, haptics, TalkBack / VoiceOver, large text)
  - [x] Scans queue through the retry queue; 200 scans in a session remain responsive. (0.3.5: every write with its key, strictly in order per stocktake (`inOrder`), the completion after every scan; a scan whose answer is lost is resent and counted once (live chaos test); 200 scans without a refetch (unit test))
  - [x] Who may run a stocktake (founder decision 2026-12-01): technicians, asset managers, administrators and auditors, never a Viewer (a stocktake records found / missing / misplaced, a change to the records). (0.3.5: the app offers it to holders of `stocktake:manage`, the permission of M3-STK-01, replacing the 0.3.2 stand-in of `asset:update` or `audit:read`; the server enforces the same rule; a Viewer does not even read stocktakes)
- **M3-STK-03** - Web stocktake screens. Size: M - Owner: Both - Deps: M3-STK-01, M1-WEB-02
  - [x] Create/close sessions, live progress, variance list with resolutions, CSV export of the variance. (0.3.5, ED-53: **Stocktakes** in the sidebar; list with tabs and progress; New stocktake by place, saved filter or category; live counts every 5 s; scan or type to confirm; tabs incl. Misplaced and Needs attention; Found / Missing / Undo; per-item and bulk choices; Finish with defaults and overrides and the failures; Cancel; Export variance (CSV) with `export:run`; Mark lost and Move off without asset editing)

### E3.5 Quality, store readiness and web scanning

- **M3-WEB-01** - Web camera scanning (Should). Size: M - Owner: Claude - Deps: M2-LIFE-08
  - [x] `BarcodeDetector` with a ZXing-js fallback for iOS Safari in the web scan input; usable as a fallback if store review slips. (0.3.7, ED-57, unreleased: **Scan with camera** beside the scan panel's field, stocktake counting and the loan desk; the browser's detector when it reads QR, Code128 and DataMatrix, else the `barcode-detector` ponyfill on zxing-wasm (zxing-cpp in WebAssembly rather than the JavaScript ZXing port), loaded on first use, `.wasm` served same-origin; a read goes through the field's own handler; single read in the panel's open mode, continuous with the phone's 2 s repeat window elsewhere; plain messages incl. the insecure LAN address. Tested with unit and mock e2e tests (a real ZXing decode in Chrome); **remains:** the founder's 0.3.7 checklist with a webcam and printed labels, and an iPhone / Android browser once an https address exists (AUDIT B.53))
  - [x] Same decode-time logging as the mobile scanner for the native-vs-web comparison. (0.3.7: scan-to-result time as on the phone, plus the decoder's time per frame and which decoder; memory only, last 20, never sent; **Scan timings** in the camera window)
- **M3-QA-01** - Device test matrix. Size: M - Owner: Both - Deps: M3-SCAN-01, M2-TAG-04, F-02
  - [ ] QR, Code128 and DataMatrix read-rate tested on a low-end Android, a mid-range Android and an older iPhone with printed M2 labels (sizes, glossy and matte, low light); results table committed to the docs.
  - [ ] Defects (for example Code128 on a specific device) become stories or documented limits.
- **M3-QA-02** - Store-readiness assessment. Size: M - Owner: Both - Deps: M3-MOB-04
  - [x] Written assessment of Apple guideline 4.8 (Sign in with Apple, since OIDC login arrives in M4/M6), in-app account deletion (5.1.1(v)) and self sign-up rules: `docs/engineering/store-readiness.md` (0.3.6, checked 2026-12-03; 24 rows, each with status, evidence and owner). 4.8: not required today (no third-party login on the phone; re-assess with SSO at M6). Account deletion: the app creates no accounts; the decision (a "Delete my account" row and public page) is the founder's with the lawyer (F-11, F-24). **Remains:** the ADRs at M6-MOBL-02 once the founder decides (deletion, public or unlisted, iPad).
  - [x] Draft privacy nutrition label and Play data-safety answers (store-readiness.md section 3, from what the app sends); permission strings reviewed and reworded, `android.blockedPermissions` for the media and storage permissions (photo picker only), `ITSAppUsesNonExemptEncryption` false, Me > About with Privacy policy and Help and support links from app config (ED-56). **Remains (founder):** public/unlisted distribution (not Apple Custom Apps) to confirm at M6; the policy and support URLs (F-11, F-27); brand assets and screenshots (F-15, F-24); name (F-30).
- **M3-QA-03** - OTA updates, code signing and minimum client version. Size: M - Owner: Both - Deps: M3-MOB-02, F-08
  - [ ] EAS Update channels per environment with code signing (key in the protected CI environment, certificate embedded in the binary), runtime versions, fixes-only policy written down (Apple 2.5.2).
  - [x] API returns a minimum supported client version; the app forces an update screen when below it; tested against a mocked version. Done in 0.3.6 (ED-56): `X-App-Version` on every app request, `X-App-Min-Version` / `X-App-Latest-Version` on the answers and in `GET /v1/capabilities`, `426 app-update-required` for an older app (`MOBILE_MIN_APP_VERSION`, `MOBILE_LATEST_APP_VERSION`), the Update required screen with the retry queue kept, the "newer version" banner; unit, e2e (direct and pooled) and live tests (AUDIT B.52). The EAS Update item above stays open for M6 (F-08).
- **M3-QA-04** - M3 founder field acceptance (UX). Size: S - Owner: Founder - Deps: all M3 stories
  - [ ] Founder runs a 50-asset stocktake and a loaner check-out/in with the phone, records task times and scan error rate, and accepts or logs changes.
  - [ ] Exit-criteria script passes on both iOS and Android.

---

## 5. Milestone M4 - Cloud beta (first real users)

**Re-plan 2026-12-02 (plan decision 29, Cloud first; founder: "Our main goal is cloud customers, not M4 self-hosted").** M4 is now the **Cloud beta**: our own hosted multi-tenant service, the first release to real users. It replaces the 2026-11-17 order (M4 Self-hosted edition, M6 Cloud launch) and the founder's earlier note "live deployment after M6": with cloud first the hosted service is the product, so the first live deployment is the Cloud beta. **Story IDs are unchanged**: a story keeps the milestone prefix it was written with even where it now lives in another milestone (an `M6-` story can sit in M4), so references in AUDIT, ED and VERSION stay valid. New stories use new IDs (`M4-TOPS-01..03`, `M4-CLD-01..04`); none is renumbered (section 13).

**Story → milestone mapping (2026-12-02).**

| Story | Was | Now |
| --- | --- | --- |
| M6-INF-01..05 (Terraform baseline, data tier, application tier and edge, delivery pipeline, cloud adapters) | M6 | **M4 Cloud beta** |
| M6-TOPS-02 (tenant lifecycle: suspend, cancel, purge) | M6 | **M4 Cloud beta** |
| M6-MON-01..03 (observability, alerting and runbooks, backups and timed restore drill) | M6 | **M4 Cloud beta** |
| M6-SEC-01 (isolation on the real stack), M6-SEC-04 (compliance pack: trust page, DPA, subprocessors, incident response) | M6 | **M4 Cloud beta** (SOC 2 tooling of SEC-04 completes by M6) |
| M6-GTM-02 (support process) | M6 | **M4 Cloud beta** |
| M4-REL-03 (upgrade mechanics: the expand/contract migration classifier) | M4 Self-hosted | **M4 Cloud beta** (the `upgrade.sh` parts wait for Self-hosted) |
| M4-SHA-02 (full tenant export), M4-SHA-04 (security review before real users), M4-SHA-05 (design-partner onboarding kit) | M4 Self-hosted | **M4 Cloud beta** |
| M4-DB-01 (narrow identity role), M4-DB-02 (retention role, offboarding purge, DSAR deletion) | M4 Self-hosted | **M4 Cloud beta** |
| **New:** M4-TOPS-01 (operator console), M4-TOPS-02 (switch organisation on web and phone), M4-TOPS-03 (first-run onboarding of an invited organisation, carved out of M6-TOPS-01) | — | **M4 Cloud beta** |
| **New:** M4-CLD-01 (production configuration), M4-CLD-02 (mobile defaults to the Cloud address), M4-CLD-03 (data protection, India DPDP Act), M4-CLD-04 (Cloud beta founder acceptance) | — | **M4 Cloud beta** |
| M5 stories (all) | M5 | M5, unchanged scope, shipped to the Cloud beta instead of self-hosted releases |
| M6-TOPS-01 (public self-serve sign-up), M6-TOPS-03 (quotas), M6-TOPS-04 (support console and impersonation), M6-TOPS-06 (Help and support: Contact support from the app) | M6 | **M6 Cloud launch** |
| M6-BILL-01..04 (billing: Stripe or Razorpay, entitlements, plan changes, parity tests) | M6 | **M6 Cloud launch** |
| M6-MON-04 (load test and capacity), M6-SEC-02 (external pen test), M6-SEC-03 (DAST, WAF, hardening) | M6 | **M6 Cloud launch** |
| M4-SHA-01 (built-in OIDC login: Google, Microsoft) | M4 Self-hosted | **M6 Cloud launch** (pull into the beta if a partner needs it) |
| M6-SSO-01..03, M6-MOBL-01..04, M6-GTM-01, M6-LAUNCH-01..02 | M6 | **M6 Cloud launch** |
| M4-BND-01..06 (adapters for self-hosting, operator observability, first-run bootstrap, Compose bundle, `caddy-web` image, `install.sh`/`upgrade.sh`/`backup.sh`) | M4 | **Self-hosted (later, on demand)**, section 7a |
| M4-LIC-01..04 (licence JWS, enforcement, issuing tool, licence screen) | M4 | **Self-hosted (later, on demand)** |
| M4-REL-01, -02, -04, -05, -06 (signed images and release pipeline, licence-gated registry, fresh-install test, N-2 upgrade test, mobile TLS test) | M4 | **Self-hosted (later, on demand)** |
| M4-SHA-03 (operator documentation), M4-SHA-06 (self-hosted founder acceptance) | M4 | **Self-hosted (later, on demand)** |

**Goal.** Run the same image as our hosted multi-tenant Cloud service in one India-region cell, safe enough for 5-10 design partners' real data: production configuration, managed Postgres with a proven restore, monitoring, error tracking and alerting to the founder's phone, organisation management through an operator console (create an organisation, invite its first owner, suspend), invite-based onboarding, Switch organisation for people in several organisations, and the data-protection (India DPDP Act) and legal documents. No billing and no public sign-up yet (M6).

**Exit criteria (demoable outcome).** On the production Cloud beta at the final domain: the founder, from the operator console, creates a design partner's organisation and invites its owner; the owner accepts, completes first-run onboarding, imports a spreadsheet, prints labels whose QR codes carry the final domain, and scans one with the phone app, which connects to the Cloud address by default; a person with logins in two organisations switches between them on web and phone. Operationally: a timed restore of the managed Postgres into a fresh environment has passed and is recorded; an induced failure (api down, error spike) reaches the founder's phone within minutes; error tracking and uptime checks are live; the isolation suite passes against the beta stack through PgBouncer; the internal security review is done; the privacy notice, terms and DPA are published; at least 5 design partners use the beta from web and phone.

**Epics:** E6.1 Cloud infrastructure (INF) - E4.6 Organisations and onboarding (TOPS) - E6.4 Monitoring and backups (MON) - E4.7 Production readiness and data protection (CLD) - E4.8 Security, export and partners (SEC, SHA, DB, REL, GTM). 25 stories (18 moved, 7 new).

**Not in the Cloud beta:** billing, public self-serve sign-up, quotas and the support console (M6); store submission (M6; partners use TestFlight and Play testing builds, M3-MOB-02); external pen test and WAF (M6); SAML/SCIM and OIDC login (M6); the Self-hosted edition (section 7a).

### E6.1 Cloud infrastructure (moved from M6)

- **M6-INF-01** - Terraform baseline. Size: L - Owner: Claude - Deps: F-16
  - [ ] Terraform (state in S3 with locking) for accounts/environments (dev, staging, prod), VPC with private subnets, KMS keys per environment, ECR, S3 buckets (attachments/exports/imports with SSE-KMS and versioning), IAM least privilege, GitHub OIDC roles; plan on PR, apply on merge with approval.
  - _Re-plan 2026-12-02:_ region ap-south-1 (Mumbai) for the Cloud beta (plan decision 29), unless the founder picks another provider (F-16).
- **M6-INF-02** - Data tier. Size: L - Owner: Claude - Deps: M6-INF-01
  - [ ] RDS PostgreSQL 18 Multi-AZ with PITR, roles `migrator`/`app` created, parameter group; PgBouncer 1.26.1+ as an ECS service in transaction mode with `max_prepared_statements` (RDS Proxy not used); small ElastiCache Redis; connection limits sized from load tests.
- **M6-INF-03** - Application tier and edge. Size: L - Owner: Claude - Deps: M6-INF-02, M1-WEB-10
  - [ ] ECS Fargate services `api`, `worker`, `scheduler`, ClamAV; ALB accepting only CloudFront; CloudFront serving the static web export from S3 with SPA fallback, `/v1/*` routed to the ALB, response-headers policy for CSP/HSTS; cookie-less file domain.
  - [ ] Deep-link, refresh and QR-URL Playwright tests pass against the deployed edge.
- **M6-INF-04** - Delivery pipeline. Size: M - Owner: Claude - Deps: M6-INF-03, M1-CI-04
  - [ ] Merge to `main` builds, scans, pushes by SHA; staging deploy runs the `migrate` task first, then services by digest with circuit-breaker rollback; manual approval promotes the same digest to prod; smoke and synthetic checks gate promotion.
- **M6-INF-05** - Cloud adapters in production. Size: M - Owner: Claude - Deps: M6-INF-01, M1-PLAT-08, M1-PLAT-09
  - [ ] KMS `KeyProvider` with `tenant_id` + purpose encryption context, Secrets Manager `SecretsProvider`, SES `MailAdapter` (SPF/DKIM/DMARC, bounce/complaint handling), S3 storage in production configuration; existing encrypted data migrates without loss in staging rehearsal.

### E4.6 Organisations and onboarding

- **M4-TOPS-01** - Operator console. Size: L - Owner: Both - Deps: M1-TEN-07, M1-TEN-09, M1-AUTH-04
  - _Status 2026-12-03: built, unreleased (0.4.0; ED-58, AUDIT B.54, migration 0232, role `app_operator`). Founder's check: [m4-checklist.md](acceptance/m4-checklist.md) 0.4.0._
  - [x] A separate operator sign-in for us (its own accounts and sessions, never a tenant login; operator accounts created only by a CLI), MFA always required, short sessions.
  - [x] Lists organisations with plan, active assets, users and creation date (aggregate counts only); **no access to tenant data** (no asset, person, file or audit reads), enforced by a database role limited to control-plane tables and the counts, and tested.
  - [x] Creates an organisation and invites its first owner through `bootstrapTenant` (M1-TEN-09): invite-based onboarding for design partners; resend an invitation; suspend and reactivate (tenant status from M1-TEN-07: a suspended organisation's requests and jobs are refused, its data kept).
  - [x] Every operator action goes to a control-plane operator audit log (operator, action, organisation, time, IP); tests prove an operator session cannot call tenant routes.
- **M4-TOPS-02** - Switch organisation on web and phone. Size: M - Owner: Both - Deps: M1-AUTH-03, M3-MOB-04
  - [x] A person whose email has logins in several organisations (the login identity already allows it; sign-in already has a choose-organisation step) gets **Switch organisation** in the web profile menu and on the mobile Me tab, listing only their own organisations. Done in 0.4.0 (ED-59): `GET /v1/auth/organisations`; the web user menu and the Me tab's Organisation row offer Switch only with two or more organisations; no password, the target sign-in's own TOTP or recovery code when it has one.
  - [x] Switching opens a session (web) or token pair (phone) for the other organisation; nothing of the previous organisation stays on screen or in the phone's caches, and the phone's retry queue never sends an action to the wrong organisation. Done in 0.4.0: `POST /v1/auth/switch` / `/v1/auth/mobile/switch`, the old sign-in revoked; the web forgets its caches and stored organisation data, reloads its other tabs and starts at the dashboard; the phone wipes its memory caches, remounts the signed-in area, reopens the queue and stocktake memory for the new sign-in; the switch is refused while the queue holds anything and the queue's requests are bound to their sign-in (`SessionChangedError`).
  - [x] Isolation tests: a switch never reaches an organisation where the person has no login; the switch is audited. Done in 0.4.0: `test/auth/organisation-switch.e2e.test.ts` direct and through PgBouncer (no login, unknown, disabled, never taken up, suspended organisation, API key, wrong client kind; `auth.organisation.switched_out` / `switched_in` in both organisations linked by the request id, neither naming the other; the control-plane event), mobile unit and live tests (AUDIT B.55).
- **M4-TOPS-03** - First-run onboarding of an invited organisation. Size: M - Owner: Both - Deps: M4-TOPS-01, M2-IMP-08, M2-TAG-03
  - _Status 2026-12-03: built, unreleased (0.4.0; ED-60, AUDIT B.56, migration 0233, permission `organisation:manage`). Founder's check: [m4-checklist.md](acceptance/m4-checklist.md) 0.4.0 first-run set-up._
  - [x] Carved out of M6-TOPS-01: when the invited owner first signs in, a short guided set-up: organisation details, currency, invite teammates, import prompt (spreadsheet), print the first labels; every step skippable and reachable again from Settings. Done in 0.4.0: Settings > Set-up guide (the first dashboard visit of an administrator of a new organisation lands there), the name and currency through the new `PUT /v1/settings/organisation` (also on Settings > Organisation), the invitation form of Settings > Users, links into the import wizard and the asset list's Print labels; a dashboard card while the guide is open, Hide, and Settings > Set-up guide to open it again; `organisation:manage` (Administrator, organisation-wide) only.
  - [x] Activation events (first asset, 100 assets, first label printed) recorded for the beta metrics (decision 20). Done in 0.4.0: `app.tenant_onboarding` (one row per organisation, FORCE RLS), each timestamp written once in the transaction that causes it (registry `createInTx`, the label worker) without ever waiting on another writer; the guide's started / completed / dismissed times too; copied by the system into `identity.tenant_overview` with the counts and shown in the operator console's Activation column (ED-60).
- **M6-TOPS-02** - Tenant lifecycle. Size: M - Owner: Claude - Deps: M6-TOPS-01
  - _Status 2026-12-17: built, unreleased (0.8.5; ED-94, AUDIT B.122, migration 0890). Runbook [organisation-lifecycle.md](engineering/runbooks/organisation-lifecycle.md); user guide [13](guides/13-export-all-your-data.md) "If your organisation was cancelled". The 30-day window is to confirm with the lawyer (F-11)._
  - [x] Suspend, cancel, retention window, scheduled purge (all data, files, search/cache entries) as audited per-tenant jobs. Done in 0.8.5 (ED-94): operator console Cancel organisation... (reason, 7-365 days, default 30) and Undo cancel... (back to the status before), audited; a cancelled organisation is refused like a suspended one; mails to the Administrators at cancellation and 7 days before the purge (six languages); the scheduler's daily `tenant.lifecycle` job purges it after the window with the existing purge (every row, file, sign-in and the directory; no search or cache entries exist outside those tables), operator audit and a tombstone without personal data; legal hold (operator console) blocks every purge; never a non-cancelled organisation. The customer's data after cancelling: by support with `tenant:export`.
  - [x] Per-tenant logical export used for single-tenant restore requests with a documented runbook. Done in 0.8.5 (AUDIT B.117): `tenant:export --slug` on a side server restored to the point in time ([backup-and-restore.md](engineering/runbooks/backup-and-restore.md) section 5). Cancel, the retention window and the purge are planned in [STATUS.md](STATUS.md) section 3d.
  - _Re-plan 2026-12-02:_ suspend and reactivate are driven from the operator console (M4-TOPS-01).

### E6.4 Monitoring and backups (moved from M6)

- **M6-MON-01** - Observability stack. Size: M - Owner: Both - Deps: M6-INF-03, F-22
  - [ ] OpenTelemetry to the chosen backend, golden-signal dashboards, per-route and per-queue panels, `tenant_id` as trace/log attribute only.
  - [x] Sentry wired for api, web and mobile. Done in 0.8.5 (AUDIT B.117): a Sentry-protocol reporter of our own for api, worker, scheduler, web and phone, pointed at GlitchTip by `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` / `EXPO_PUBLIC_SENTRY_DSN`, off when empty, personal data scrubbed; dependency checks on the internal `/status` and new gauges ([monitoring.md](engineering/monitoring.md)). The GlitchTip and Grafana Cloud accounts and dashboards wait on F-22.
- **M6-MON-02** - Alerting, status page and runbooks. Size: M - Owner: Both - Deps: M6-MON-01
  - [x] Alarm rules on availability SLO (99.9% proposal), p95 budgets, queue age, DB saturation, disk, backup age, failed jobs; runbooks for the main incident types. Done in 0.8.5 (AUDIT B.117): `docs/engineering/monitoring/alert-rules.yml` (26 rules, promtool-tested) and `docs/engineering/runbooks/` (eight runbooks).
  - [ ] Failed-deploy alarm; on-call route to the founder; public status page; synthetic checks for login and scan flow (need the F-22 accounts).
  - _Re-plan 2026-12-02:_ the on-call route to the founder's phone, error tracking and uptime/synthetic checks are required for the beta; the public status page may wait for M6.
- **M6-MON-03** - Backups and timed restore drill (never cut). Size: M - Owner: Both - Deps: M6-INF-02
  - [x] PITR, nightly full backups retained 35 days, encrypted before upload; a timed restore into a fresh environment executed and recorded against RPO 15 min / RTO 4 h; the quarterly drill checklist. Done in 0.8.5 (AUDIT B.117) with pgBackRest against a local MinIO standing in for R2: [backup-and-restore.md](engineering/runbooks/backup-and-restore.md), `scripts/backup/restore-drill.sh`.
  - [ ] The same against the real R2 bucket on the production server; cross-region copy, bucket versioning and object lock; the first quarterly drill in the calendar (need the founder's accounts).

### E4.7 Production readiness and data protection

- **M4-CLD-01** - Production configuration. Size: M - Owner: Claude - Deps: M6-INF-03, M6-INF-05
  - [ ] HTTPS only (HSTS), secure cookies (`SESSION_COOKIE_SECURE=true`), real email through the cloud mail adapter, `WEB_BASE_URL` and the scan URL on the final domain so printed labels and mailed links are right; the api refuses to start in production with a `localhost` or plain-HTTP address.
  - [ ] Real client IP: `TRUST_PROXY` set to the edge hops (CloudFront and the load balancer) so per-IP throttling, security events and audit rows see the caller's address; a forged `X-Forwarded-For` is not believed (test).
  - [ ] The remaining development defaults are reviewed and listed in the runbook (secrets from the secrets store, debug off, CORS, upload limits, demo seed off).
- **M4-CLD-02** - The mobile app defaults to the Cloud address. Size: S - Owner: Claude - Deps: M3-MOB-03, M4-CLD-01
  - [ ] Beta and store builds connect to the Cloud address by default (per EAS profile); entering another server address or scanning a setup QR moves under "Advanced"; an MDM-preset address still wins.
  - [ ] Recorded as an engineering decision when built (follows plan decision 29).
- **M4-CLD-03** - Data protection (India DPDP Act). Size: M - Owner: Both - Deps: F-11, F-31, M4-DB-02, M4-SHA-02
  - [ ] Privacy notice, terms and DPA (we act for the customer organisation as its processor; for our own sign-up data we decide) published and linked from sign-in, invitations and the app; a grievance contact.
  - [ ] Breach-response runbook (who tells the customer organisation, how fast, and what it needs for its own reports to the Data Protection Board and the people affected), rehearsed once.
  - [ ] Erasure of a person on request and the organisation offboarding purge (M4-DB-02) work end to end; retention periods written down; subprocessor list (cloud, email, error tracking, monitoring) current.
  - _Status 2026-12-16: **drafts ready for the lawyer**, nothing ticked (released in 0.8.5; AUDIT B.120). [docs/legal/](legal/lawyer-brief.md): the lawyer's brief (roles, documents needed, product rules for the Terms, 17 discrepancies between the website drafts and the code, 10 product gaps F-1..F-10, questions), the personal data inventory checked against the code (retention and deletion as built), the subprocessor list (chosen / proposed), the incident-response plan with the breach runbook (legal deadlines to confirm; not rehearsed yet). Still open: the lawyer's texts, publishing and linking them (sign-in, invitations, sign-up acceptance: gap F-6), the grievance contact, the rehearsal, retention periods built for the tables without one (F-1, F-2)._

### E4.8 Security, export and partners

- **M6-SEC-01** - Isolation verification on the real stack. Size: M - Owner: Claude - Deps: M6-INF-02
  - [ ] The full isolation suite (direct-partition, NULLIF, negative control) runs against the staging cell through the production PgBouncer configuration; role audit confirms `app` has no BYPASSRLS and no privileges on partitions in RDS.
- **M4-SHA-04** - Security review before real users. Size: L - Owner: Both - Deps: M4-REL-04
  - [x] ASVS L2 self-assessment completed with evidence links; dependency, secret and container scans clean; manual tenant-isolation attack session by a fresh sub-agent given only the repo (no prior context), findings fixed.
  - [x] Threat model updated for the self-hosted deployment; interim external review is a founder decision (see section 12), since the formal pen test is scheduled in M6.
  - _Re-plan 2026-12-02:_ the review covers the Cloud beta stack (threat model for the hosted deployment); real partner data arrives before the M6 pen test, so F-29 decides on an interim external review.
  - _Status 2026-12-07: done on branch `worktree-agent-a28c266d03f3cfbfe`, unreleased (0.4.0; ED-65, AUDIT B.62, migration 0280). Report and ASVS L2 table [security-review-2026-12.md](engineering/security-review-2026-12.md); four fresh reviewers by area; 1 High, 5 Medium and 5 Low fixed with tests that failed before; 3 Low deferred; 2 Low and 2 Info need a founder action; scans clean. Threat model section 8a covers the hosted Cloud beta (the self-hosted rows stay for the postponed edition). F-29 is still the founder's: the review recommends an interim external test of the staging Cloud stack before the first partner's data (report section 6). The Cloud edge must carry the web's security headers (SR-11) when M4-CLD-01 builds it._
- **M4-DB-01** - Narrow DB role and separate pool for identity-schema lookups. Size: M - Owner: Claude - Deps: M1-TEN-08, M1-AUTH-02
  - [x] The `app` role cannot SELECT `identity.credential` (permission denied, 42501); the app role loses access to `identity.credential` and `identity.session`.
  - [x] Login still works through a separate identity pool that uses the narrow role; the isolation suite is updated for the new grants (direct and through PgBouncer).
  - _Re-plan 2026-12-02:_ required before real partner data is on the Cloud beta.
  - _Status 2026-12-04: built, unreleased (0.4.0; ED-61, AUDIT B.57, migration 0240, role `app_identity`, `IDENTITY_DATABASE_URL`; runbook [database-roles.md](engineering/database-roles.md)). Founder's check: [m4-checklist.md](acceptance/m4-checklist.md) 0.4.0 database roles._
- **M4-DB-02** - Retention DB role for audit/asset_history partition drops, tenant offboarding purge and DSAR deletion. Size: M - Owner: Claude - Deps: M1-TEN-06, M1-PLAT-04
  - [x] A dedicated retention role runs partition drops, offboarding purge and DSAR deletion; the `app` role still cannot DELETE or DROP.
  - [x] Each purge is audited and tested with two tenants (purging one leaves the other's rows intact).
  - _Re-plan 2026-12-02:_ also serves erasure requests under the India DPDP Act (M4-CLD-03).
  - _Status 2026-12-04: built, unreleased (0.4.0; ED-62, AUDIT B.58, migration 0241, role `app_retention`, `RETENTION_DATABASE_URL`; CLI `tenant:purge`, `person:erase`, `retention:run`; runbook [database-roles.md](engineering/database-roles.md)). No operator-console button yet (follow-up). Founder's check: [m4-checklist.md](acceptance/m4-checklist.md) 0.4.0 database roles and retention._
- **M4-REL-03** - Upgrade mechanics. Size: M - Owner: Claude - Deps: M4-BND-06
  - [x] Expand/contract-only migrations enforced by a CI migration classifier (contract steps allowed only in a later release); any supported version upgrades directly to latest. Done in 0.4.0 for the Cloud: `apps/api/scripts/migration-classifier.mjs` in the CI `check` job classifies every migration after 0260 (expand / contract / data / unknown, against the schema replayed from 0001); a contract step needs a `-- contract:` marker verified against the release tags (at least one release after the code stopped using the old shape); a nightly upgrade test runs the previous release against the new schema (`upgrade.yml`). "Any supported version upgrades directly" is the Self-hosted N-2 rule: open, with M4-REL-05.
  - [ ] Pre-upgrade backup prompt, automatic migration, health-gated rollback by digest; downtime under 5 minutes measured. _Waits for the Self-hosted edition (section 7a)._
  - _Re-plan 2026-12-02:_ in the Cloud beta this is the expand/contract migration classifier (deploys without downtime); the `upgrade.sh` backup prompt and rollback by digest come with the Self-hosted edition (section 7a).
  - _Status 2026-12-07: classifier part built, unreleased (0.4.0; ED-64, AUDIT B.61; developer guide "Writing migrations: expand and contract"; CI [ci.md](engineering/ci.md) section 7). Past migrations reported once in B.61 (0240 was a contract step: 0.3.6 cannot sign in against the 0.4.0 schema)._
- **M4-SHA-02** - Full tenant data export. Size: M - Owner: Claude - Deps: M2-IMP-01
  - _Status 2026-12-04: built, unreleased (0.4.0; ED-63, AUDIT B.59, migration 0260). Founder's check: [m4-checklist.md](acceptance/m4-checklist.md) 0.4.0 data export. User guide [13](guides/13-export-all-your-data.md)._
  - [x] Owner-only job exports every entity as CSV plus a JSON bundle (and attachments) as a downloadable archive; works in read-only licence mode. Done in 0.4.0: Settings > Data export (organisation-wide Administrators, `organisation:manage`; never a location administrator or an API key), worker job `data_export.run` writing one zip (README, manifest, `data/<entity>.csv` for 36 tables, `data.json`, `import/*.csv`, `files/`) under RLS, streamed, with progress, a notification and an email, a signed download link per request (audited), deleted after 7 days; every `app` table classified as exported or not (tested), no secrets (tested). The read-only licence mode does not exist yet (Self-hosted edition, section 7a); the export only reads, so it is to stay allowed there.
  - [x] Export re-imports into a new install through the M2 importers for the core entities (round-trip test). Done in 0.4.0: locations, departments, people and assets (with categories, manufacturers, models, vendors, status labels, custom field values, the current holder) import into a fresh organisation and export again identically (API e2e, direct and through PgBouncer).
  - _Re-plan 2026-12-02:_ kept in the Cloud beta for data portability and DPDP requests; "works in read-only licence mode" applies once the Self-hosted edition exists.
- **M6-SEC-04** - Compliance pack. Size: M - Owner: Both - Deps: F-11, F-20
  - [ ] Trust/security page, DPA, subprocessor list, incident-response plan with 72 h notification, access-review process; compliance-automation tooling connected and policies adopted for SOC 2 Type I readiness.
  - _Re-plan 2026-12-02:_ trust page, DPA, subprocessor list and incident-response plan are needed for the beta (with M4-CLD-03); the SOC 2 tooling and policies complete by M6.
  - _Status 2026-12-16: **drafts ready**, nothing ticked (released in 0.8.5; AUDIT B.120): a Security (trust) page draft that claims only what is built ([security-page-draft.md](legal/security-page-draft.md)), the subprocessor list ([subprocessors.md](legal/subprocessors.md)), the incident-response plan with severity levels, containment by runbook and notification deadlines marked "to confirm with the lawyer" ([incident-response.md](legal/incident-response.md)), the DPA inputs in the lawyer's brief. Open: the DPA text (lawyer), the access-review process, SOC 2 tooling (F-20)._
- **M6-GTM-02** - Support process. Size: S - Owner: Both - Deps: F-27
  - [ ] Support inbox and ticket workflow, response targets per tier, incident communication templates.
  - _Re-plan 2026-12-02:_ a support inbox and response targets for the design partners in the beta; per-tier targets for paid plans at M6.
  - _Status 2026-12-16: **draft ready**, nothing ticked (released in 0.8.5; AUDIT B.120): [support-process.md](legal/support-process.md) with the inbox flow (in-app Contact support and email), data requests handled by role, support-access rules, request severities, response targets per plan as a **proposal for the founder**, and communication templates. Open: the real support address and mailbox (F-27), the founder's decision on the targets._
- **M4-SHA-05** - Design-partner onboarding kit. Size: M - Owner: Both - Deps: M4-SHA-03, F-10, F-11
  - [ ] Partner agreement and licence terms (F-11) attached to each issued licence; a guided first-install call checklist; feedback channel; weekly check-in template.
  - [ ] Manual capture of the decision-20 keep/kill metrics (import success on real data, scanning comparison, willingness to pay vs Snipe-IT hosted) in a tracker.
  - _Re-plan 2026-12-02:_ partners sign a design-partner agreement (F-11) and sign in on the Cloud beta; no licence file; the M4-SHA-03 dependency is replaced by the user guides and the onboarding of M4-TOPS-03.
- **M4-CLD-04** - Cloud beta founder acceptance (UX). Size: S - Owner: Founder - Deps: all Cloud beta stories, F-10
  - [ ] Founder runs the exit-criteria script on the production beta and signs off; at least 5 design partners have signed in from web and phone.

---

## 6. Milestone M5 - Importer, licences, reports, webhooks, API completeness

**Goal.** Close the feature gaps that make Snipe-IT migrations and daily operation credible: a one-click Snipe-IT importer, software licences with seats and expiry, reports and a dashboard, signed webhooks, an audit log UI, and a REST API that is complete, documented and conformance-tested. Shipped to the Cloud beta and its design partners as it is built (re-planned 2026-12-02, plan decision 29; this was "monthly self-hosted releases").

**Exit criteria (demoable outcome).** (1) A seeded Snipe-IT instance with 5,000 assets, users, licences, accessories, consumables and history is imported through the wizard (URL + token) with progress, resumability after a forced restart, and a verified object-count reconciliation; (2) licences with seats are assigned to people/assets and an expiring licence triggers an alert; (3) the dashboard and ten standard reports render with filters and export to CSV/XLSX; (4) a webhook endpoint receives HMAC-signed events, survives a failing receiver with retries, and the delivery log shows replay; (5) the audit log screen filters and exports; (6) a script using only the generated client and an API key performs the full custody workflow, and the CI parity gate proves every UI action has an endpoint.

**Epics:** E5.1 Snipe-IT importer (SNIPE) - E5.2 Licences (LIC) - E5.3 Reports and dashboard (RPT) - E5.4 Webhooks (HOOK) - E5.5 Audit log (AUD) - E5.6 REST API completeness (API) - E5.7 Quality and partners (QA, BUF, UX). 27 stories.

### E5.1 Snipe-IT importer

- **M5-SNIPE-01** - Snipe-IT API client. Size: L - Owner: Claude - Deps: M2-IMP-01, M1-PLAT-08
  - [x] Bearer-token client that respects 120 requests/min and 500 rows/page by default (configurable for self-hosted sources), backs off on 429, is resumable and SSRF-safe (validated DNS, no private ranges unless an explicit self-hosted allow-list); token stored envelope-encrypted in `integration_connection` (M5-SNIPE-05); for a one-off import the connection row and its credentials are purged when the job completes or is cancelled, unless the admin explicitly saves the connection for repeat imports. (0.5.2, ED-71, B.69)
  - [ ] Contract tests against a recorded Snipe-IT API fixture set and against a dockerised Snipe-IT in CI. (0.5.2: the recorded fixture set and the fake Snipe-IT are done, B.69; the dockerised Snipe-IT is not built: founder decision, B.69)
  - [x] No Snipe-IT code is copied (AGPL-3.0); only the public API is used. (0.5.2, ED-71, B.69)
- **M5-SNIPE-02** - Object mapping and staged import. Size: L - Owner: Claude - Deps: M5-SNIPE-01, M5-LIC-02
  - [x] Pulls in dependency order: fieldsets and custom fields, status labels, suppliers, companies, categories, manufacturers, models, locations, users, assets, accessories, consumables, licences and seats, maintenances, files; stages into `import_row`. (0.5.2, ED-71, B.69)
  - [x] Per-object reconciliation report (source count vs staged vs created vs skipped with reasons); `external_source`/`external_id` set for idempotent re-runs. (0.5.2, ED-71, B.69)
  - [x] ChromeOS devices loaded by google2snipe import correctly (fixture assumption, not checked against a real google2snipe instance). (0.5.2, ED-71, B.69)
- **M5-SNIPE-03** - History and activity import. Size: M - Owner: Claude - Deps: M5-SNIPE-02
  - [x] Optional last stage importing per-asset history (checkouts, check-ins) into the custody timeline; `/reports/activity` evaluated as a cheaper source and the decision recorded. (0.5.2, ED-71, B.69)
  - [x] Time estimate shown before starting (about 42 minutes for 5,000 assets at 120 req/min) and the stage can be skipped. (0.5.2, ED-71, B.69)
- **M5-SNIPE-04** - Wizard, dry run and import test bench. Size: L - Owner: Both - Deps: M5-SNIPE-02, M2-IMP-08
  - [x] Wizard: URL + token, connection test, object selection, dry run preview using the M2 dry-run machinery, progress UI, resume after restart. (0.5.2, ED-71, B.69)
  - [ ] CI test bench seeds a dockerised Snipe-IT with 5,000 assets and compares counts; founder runs it against a design partner's real (or anonymised) instance and records results. (0.5.2: the 5,000-asset run is against the fake Snipe-IT, B.69; the founder run is the M5 checklist, section 0.5.2)

- **M5-SNIPE-05** - `integration_connection` table with envelope-encrypted credentials; Snipe-IT importer reads credentials from it. Size: M - Owner: Claude - Deps: M5-SNIPE-01, M1-PLAT-08
  - [x] Tenant table `integration_connection` (provider, base URL, credential envelope-encrypted with tenant and purpose context, key version); CRUD API with audit; credential never returned after save. (0.5.2, ED-71, B.69)
  - [x] The Snipe-IT importer loads its token from `integration_connection` at run time; a run without a connection fails with a clear problem response. (0.5.2, ED-71, B.69)
  - [x] One-off import credentials purged on completion/cancel; saved connections only on explicit opt-in. (0.5.2, ED-71, B.69)
  - [x] Isolation suite covers the new table and routes (direct and through PgBouncer). (0.5.2, ED-71, B.69)

### E5.2 Licences

- **M5-LIC-01** - Software licence records. Size: M - Owner: Claude - Deps: M1-REG-01, M1-REG-11
  - [x] `license` tenant table (product, vendor, key stored envelope-encrypted, seats, purchase date/cost, expiry, notes, category kind=license); CRUD API, audit, events. (0.5.1, ED-66, B.63)
- **M5-LIC-02** - Seat assignment. Size: M - Owner: Claude - Deps: M5-LIC-01, M2-USR-01
  - [x] `license_seat` assigned to a person or an asset; over-assignment refused; unassign/reassign with history; concurrent assignment cannot exceed seats (test). (0.5.1, ED-66, B.63)
- **M5-LIC-03** - Expiry and renewal alerts. Size: M - Owner: Claude - Deps: M5-LIC-01, M2-NOT-01
  - [x] Scheduler emits `license.expiring` at configurable lead times (for example 60/30/7 days) once each; included in digests; warranty-expiry alerts for assets added on the same mechanism. (0.5.1, ED-66, B.63)
- **M5-LIC-04** - Licence UI and CSV import. Size: L - Owner: Both - Deps: M5-LIC-02, M2-IMP-08
  - [x] List/detail/seat management UI, filter by expiring/over-assigned; licence key reveal is permission-gated and audited. (0.5.1, ED-66, B.63)
  - [x] CSV template and importer support for licences and seats. (0.5.1, ED-66, B.63)
  - [x] On the phone (founder decision 2026-12-07): the Licences of a scanned asset on its card and of a person (a
    small person view from the loan desk's borrower and the card's holder); Add licence (a bottom sheet: search,
    seats used, full and over-assigned licences disabled with the reason) and Free seat for `license:manage`,
    through the retry queue (exactly once) with Undo for 10 s. (0.5.1, B.63)
- **M5-LIC-05** - (Could, on request) A read-only licence list on the phone (search, seats used, expiring/over-assigned
  badges). Size: S - Owner: Claude - Deps: M5-LIC-04 - **unscheduled** (founder decision 2026-12-07: noted, built on
  request)
  - [ ] A Licences list reachable from the phone's Assets or Me tab: search, "40 of 60 seats used", Expired / Expiring
    soon / Over-assigned badges; read-only (`license:read`), the server's scope.
- **M5-LIC-06** - (Could, on request) Show key on the phone for `license:reveal` holders, audited like the web, hidden
  again after a few seconds. Size: S - Owner: Claude - Deps: M5-LIC-04 - **unscheduled**; held back because a key on
  a phone screen leaks more easily (founder decision 2026-12-07)
  - [ ] **Show key** through `POST /v1/licenses/{id}/reveal-key` (audited `license.key_revealed`), the key hidden again
    after a few seconds and when the app goes to the background, never cached or logged, screenshots discouraged.

### E5.3 Reports and dashboard

- **M5-RPT-01** - Standard report framework and ten reports. Size: L - Owner: Claude - Deps: M2-LIFE-06, M5-LIC-02
  - [x] Reports: inventory, by location, by assignee, aging, warranty expiry, licence expiry, checkout history, stocktake variance, cost summary, loaner/overdue; implemented through `security_invoker` views or tenant-scoped queries only, listed in the schema lint.
  - [x] Each report is filterable, paginated, exportable, permission-gated and exercised with 50k-asset data within the performance budget. (0.5.3, unreleased; ED-72, AUDIT B.70: every first page at most 233 ms p95 at 50,000 assets)
- **M5-RPT-02** - Reports UI and export. Size: M - Owner: Both - Deps: M5-RPT-01
  - [x] Report picker, filters, column control, CSV and XLSX export through a worker job; exports audited. (0.5.3, unreleased)
- **M5-RPT-03** - Dashboard (fixed widgets). Size: M - Owner: Both - Deps: M5-RPT-01
  - [x] Counts by status/category/location, expiring items, overdue returns, recent activity, low stock; widgets lazy-load and respect role and location scope; p95 < 500 ms server side. (0.5.3, unreleased; at most 63 ms p95)
- **M5-RPT-04** - Straight-line depreciation (Should). Size: M - Owner: Claude - Deps: M1-REG-05
  - [x] Per-model or per-asset depreciation months and residual value; current value computed on read; depreciation report. (0.5.3, unreleased)

### E5.4 Webhooks

- **M5-HOOK-01** - Endpoint management and event catalogue. Size: M - Owner: Claude - Deps: M1-PLAT-05, M1-PLAT-08
  - [x] `webhook_endpoint` CRUD with event filters and per-endpoint secret (envelope-encrypted, shown once); catalogue includes `asset.created/updated/checked_out/checked_in/status_changed`, `license.expiring`, `stocktake.completed`, `loan.overdue`; payloads equal the API representation. (0.5.4, ED-74, B.72)
- **M5-HOOK-02** - Signed delivery with retries. Size: L - Owner: Claude - Deps: M5-HOOK-01, M1-PLAT-06
  - [x] HMAC-SHA256 over `timestamp.body`, headers `X-Signature`, `X-Timestamp`, `X-Event-Id`; 10 s timeout; exponential backoff with jitter (about 8 attempts over about 24 h), then dead; repeated failure auto-pauses the endpoint and notifies admins. (0.5.4, ED-74, B.72)
  - [x] SSRF controls: DNS resolved once, private/link-local/metadata ranges blocked, connection pinned to the validated IP, no redirects to blocked ranges; tested with hostile fixtures. (0.5.4: redirects are never followed; ED-74, B.72)
  - [x] First-attempt latency p95 < 30 s after commit. (0.5.4: 2.9 s measured, B.72)
- **M5-HOOK-03** - Delivery log, replay and rotation. Size: M - Owner: Both - Deps: M5-HOOK-02
  - [x] `webhook_delivery` log (partitioned, parent-only grants) with status, latency, attempt history; admin replay creates a new delivery; secret rotation keeps the old secret valid for an overlap window; UI and API. (0.5.4, ED-74, B.72)

### E5.5 Audit log

- **M5-AUD-01** - Audit log UI and export. Size: M - Owner: Both - Deps: M1-PLAT-04
  - [x] Filter by actor, entity, action, date; drill-through to the entity; before/after diff view with redaction; CSV export (audited as a sensitive read). (0.5.4, ED-73, B.71: Settings > Audit log; XLSX too; the diff redacted again on every read)
- **M5-AUD-02** - Retention and purge. Size: M - Owner: Claude - Deps: M5-AUD-01, M1-TEN-06
  - [x] Retention per tier (30 days Free, 1 year Starter, 3 years Pro, custom Enterprise) enforced by dropping old partitions or a narrowly granted retention role (the `app` role still cannot delete); purge is audited and tested with two tenants. (0.5.4, ED-73, B.71: an organisation setting, default the service maximum of 36 months, deleted per organisation under its own RLS context by `app_retention`, `audit_log.purged` in the same transaction; the tiers themselves wait for billing in M6, founder question in ED-73)

### E5.6 REST API completeness

- **M5-API-01** - API keys. Size: L - Owner: Claude - Deps: M1-TEN-08, M1-AUTH-01
  - [x] Scoped keys (`resource:action`), expiry, optional name/owner, shown once, stored hashed, looked up by prefix through `identity`; revocation and last-used tracking; UI. (0.5.5, ED-75, B.73: the owner is the creator; no wildcards, never `apikey:manage`; Settings > API keys)
  - [x] Key principals appear as `api_key` actors in audit; a key never exceeds its creator's permissions. (0.5.5, ED-75, B.73: checked at creation and cut down at every request; the audit log names the key)
- **M5-API-02** - Rate limiting. Size: M - Owner: Claude - Deps: M5-API-01
  - [x] Per-tenant limits by tier (Free 60, Starter 120, Pro 600 requests/min as configuration) via Redis, with `RateLimit-*` headers and 429 problem responses; Self-hosted unlimited by default. (0.5.5, ED-75, B.73: counted in PostgreSQL, not Redis (founder question 1); one default `RATE_LIMIT_PER_MINUTE` = 120 until plans (M6), 0 = unlimited for self-hosted, a per-organisation override with the CLI)
- **M5-API-03** - UI-API parity gate. Size: M - Owner: Claude - Deps: M1-PLAT-03
  - [x] CI check enumerates UI actions (declared in a manifest used by the web app) and fails if any lacks an OpenAPI operation; gaps found are filled in this story. (0.5.5, ED-76, B.74: the manifest is derived from the web's typed-client calls and downloads, `scripts/ci/ui-api-parity.mjs`; 271 actions, no gap; the contract gap found by the conformance suite, the import rows page size, is fixed)
- **M5-API-04** - OpenAPI polish and developer docs. Size: M - Owner: Claude - Deps: M5-API-03
  - [x] Examples for every operation, error catalogue, auth guide, pagination/idempotency/ETag guides, webhook verification samples (Node, Python, PowerShell), published docs site, Postman/Insomnia collection, TypeScript client published (OpenAPI-generated Python client is a Could). (0.5.5, ED-76, B.74: all built in `docs/developers/`; the HTML reference is built but not published and the TypeScript client is publish-ready but not published: founder questions 1 and 2 of ED-76; no Python client)
  - [x] Changelog and a deprecation policy page (12 months, 6 months from 2026-12-10). (0.5.5, ED-76: `docs/developers/changelog.md`, `docs/developers/deprecation-policy.md`)
- **M5-API-05** - API conformance suite. Size: M - Owner: Claude - Deps: M5-API-03
  - [x] Automated conformance tests assert on every resource: RFC 9457 errors, cursor pagination, ETag/If-Match, `Idempotency-Key` where specified, bulk semantics, audit and outbox emission. (0.5.5, ED-76, B.74: `apps/api/test/conformance`, data-driven from the contract, explicit exemptions)
- **M5-API-06** - Isolation suite extension. Size: M - Owner: Claude - Deps: M5-API-01, M5-HOOK-02, M5-RPT-01
  - [x] Suite covers API-key auth (a key from tenant A against tenant B ids), webhook SSRF fixtures, report views (security_invoker verified), Snipe-IT import rows, and webhook delivery partitions (direct-partition test); direct and pooled passes green. (0.5.5, ED-75, B.73)

### E5.7 Quality and partners

- **M5-QA-01** - Performance regression pass. Size: S - Owner: Claude - Deps: M5-RPT-03, M5-LIC-02
  - [x] Nightly perf budgets (list, search, scan, reports, dashboard) re-run on the full data model with 2 x 50k assets and 5k licences; regressions fixed or budgets consciously amended. (2026-12-09, unreleased, in 0.5.6; AUDIT B.76: 51 endpoints incl. licences, the 11 reports, the overview, widgets, audit log, delivery log and API keys, pooled and direct, all within budget; fixed: reports answering 500 under concurrent load (Postgres `/dev/shm`), the real error hidden behind `25P02`, report exports 3x faster; the reports and the overview measured at 2 connections in the nightly, budgets unchanged; no migration.)
- **M5-BUF-01** - Partner feedback buffer. Size: L - Owner: Both - Deps: M4-SHA-05
  - [ ] Reserved capacity (about 20% of the milestone) for defects and top-voted requests from design partners; each release to the Cloud beta ships with notes.
- **M5-UX-01** - M5 founder acceptance. Size: S - Owner: Founder - Deps: all M5 stories
  - [ ] Founder runs the exit-criteria script, including a Snipe-IT migration of a real instance if a partner supplies one.

---

## 7. Milestone M6 - Cloud launch

**Goal.** Open the Cloud service (live since the M4 Cloud beta) to the public: billing (Stripe, or Razorpay for India alongside or instead; founder decision F-17), public self-serve sign-up with email verification and abuse controls, the store apps through review, an external penetration test, hardening, quotas and a support console, public docs and onboarding polish, and the SAML/SCIM add-on (re-planned 2026-12-02, plan decision 29). Cloud is the way to buy; the Self-hosted edition is built only on demand (section 7a).

**Exit criteria (demoable outcome).** A stranger signs up at the public URL, verifies email, lands in the onboarding (M4-TOPS-03), imports a spreadsheet, pays through the chosen provider (or stays on Free with 250 active assets), invites a colleague, signs in on the store-installed mobile app and scans a label. Operationally: the external pen test with multi-tenant scope reports zero open cross-tenant findings; the load test and capacity model are done; the store apps are approved; the status page and support inbox exist; the dashboards, alerts, restore drill and isolation run proven in the Cloud beta are re-run; the go/no-go checklist is signed.

**Epics:** E6.2 Multi-tenant operations (TOPS) - E6.3 Billing and entitlements (BILL) - E6.4 Capacity (MON) - E6.5 Security (SEC) - E6.6 SSO and OIDC (SSO, SHA) - E6.7 Mobile launch (MOBL) - E6.8 Go-to-market and launch (GTM, LAUNCH). 21 stories (the 2026-12-02 re-plan moved 13 to the Cloud beta and brought M4-SHA-01 here).

### E6.2 Multi-tenant operations

- **M6-TOPS-01** - Self-serve signup and onboarding. Size: L - Owner: Both - Deps: M1-TEN-09, M6-INF-05
  - _Status 2026-12-09: built, unreleased (0.6.1; ED-78, AUDIT B.78, migrations 0520, 0540). Founder's check: [m6-checklist.md](acceptance/m6-checklist.md) 0.6.1._
  - [x] Sign-up in two steps (founder 2026-12-09, ED-78 amendment): the person signs up with their own details, then the emailed link opens "Create your organisation" with the invitations of the email first (Join); 7 days to finish (since the founder's decision of the same day: signing in with the sign-up's email and password asks to confirm the email, then shows the step; no separate link); Create an organisation in the user menu for signed-in people (the current password, then a switch).
  - [x] Signup with email verification, bot/abuse controls and rate limits; tenant bootstrapped in seconds; onboarding wizard (organisation type templates, import prompt, invite teammates, print first labels). Done in 0.6.1: `/v1/signup` (nothing before the email is verified; the bootstrap on Free, the person signed in as Administrator, the M4-TOPS-03 set-up guide); a honeypot, a signed timing token and daily limits instead of a CAPTCHA (founder question, ED-78); `SIGNUP_ENABLED` off in production. Organisation-type templates are not built (the set-up guide covers the rest).
  - [x] One Free organisation per person (plan decision 30, 2026-12-03): a verified email that already created a Free organisation can create another only on a paid plan (from 2026-12-10 no customer request for approval; from 2026-12-11 no operator approval either: for a special case the operator creates the organisation with Create organisation and invites the person as owner); invitations into other organisations are never limited. Done in 0.6.1: `403 second-free-organisation`, `/v1/signup/checkout` (fake provider), the console's Sign-ups page and `POST /v1/operator/signup-approvals` (audited; a fresh link by mail). Changed in 0.6.7: the operator's approval (`GET`/`POST /v1/operator/signup-approvals`, the waiting list, Approve second Free organisation, Approve an email in advance) removed; `approval_requested` deprecated, always `false` (ED-78 amendment of 2026-12-11).
  - [x] Funnel events captured (signup, first asset, 100 assets, first label printed) for the activation metric. Done in 0.6.1: `identity.signup_funnel` (sign-up started, email verified, organisation created, checkout) plus the activation timestamps of ED-60; `GET /v1/operator/funnel`.
  - _Re-plan 2026-12-02:_ the onboarding wizard pieces for invited organisations moved to the Cloud beta as M4-TOPS-03; this story keeps public self-serve sign-up (anyone creates an organisation) with email verification, bot/abuse controls and rate limits, and the sign-up funnel events.
- **M6-TOPS-03** - Quotas and noisy-neighbour controls. Size: M - Owner: Claude - Deps: M5-API-02
  - _Status 2026-12-10: quotas built, unreleased (0.6.6; ED-81, AUDIT B.82, migration 0600). Founder's check: [m6-checklist.md](acceptance/m6-checklist.md) "Plan limits"._
  - [x] Per-tenant concurrency limits for jobs, import/export quotas, storage quotas by tier. Done in 0.6.6 (ED-81): imports at a time (Free 1, Starter 2, Pro 3, Enterprise 4; `429 import-quota-exceeded`, never above `IMPORT_MAX_CONCURRENT`), list exports waiting per organisation (3 / 5 / 8 / 12; `429 export-quota-exceeded`), rows per import file (5,000 / 25,000 / 100,000 / 100,000), stored files per plan (1 GB / 10 GB / 50 GB / by agreement; `403 storage-limit-reached` on a new upload only; a counter kept by a trigger, recounted daily; exports and data-export archives never count), operator overrides of storage and audit retention; the storage bar on Settings > Plan and billing and in the operator console.
  - [x] An organisation over its plan's file storage (a smaller plan, a lapse): the day it went over is recorded and its Administrators are reminded when it first goes over and then monthly, nothing is deleted, new uploads stay refused (founder 2026-12-10, ED-81 amendment; migration 0640; the web banner and the storage meter say "Over your plan's file storage since <date>" with links to Data export and Plan and billing). Done in 0.6.6.
  - [x] Per-tenant usage and error views from logs/traces to find noisy tenants. Done, released in 0.8.5 ( ED-96, AUDIT B.124, migration 0940): not from logs (they hold personal data and are not kept by us) but from counters each process keeps in memory and adds every minute to `identity.tenant_usage_hourly` (30 days; daily rows 13 months); the operator console's Usage page, the Usage column, sort and filter of Organisations, `GET /v1/operator/organisations/{id}/usage` (audited), optional top-N Prometheus gauges.
  - [x] A daily limit on organisations created per email and per IP address (plan decision 30), with the refusals in the security log. Done in 0.6.1 (ED-78): `SIGNUP_ORGS_PER_EMAIL_PER_DAY` (3) and `SIGNUP_ORGS_PER_IP_PER_DAY` (5), `429` with `Retry-After`, `throttled` events in `identity.security_event`.
- **M6-TOPS-04** - Support console and impersonation. Size: M - Owner: Claude - Deps: M1-TEN-07
  - _Status 2026-12-10: built, unreleased (0.6.6; ED-82, AUDIT B.83, migration 0620). Founder's check: [m6-checklist.md](acceptance/m6-checklist.md) "Support console"; user guide [24](guides/24-let-support-look-in.md)._
  - [x] Time-boxed, tenant-approved, fully audited impersonation; no standing production access. Done in 0.6.6: an organisation's Administrator grants support access (Settings > Support access: 1 hour, 24 hours by default or 7 days; read-only by default or "allow changes"; a note; revocable, expiring, one at a time); while it is in force an operator starts a support session from the operator console (at most an hour, never past the grant) as a separate principal (`actor_type: support`, acting for the granting Administrator, never the customer's login) with a fixed deny-list and read-only refusals; every request in the organisation's audit log (as the operator, marked support) and the operator audit log; the Administrators emailed at the start; web only.
  - [x] Staff access protected by MFA: the operator's TOTP at every console sign-in (ED-58) and again at every support session start.
  - [ ] Staff access protected by SSO: waits on the choice of an SSO vendor for our staff (ED-82, Later).
- **M6-TOPS-05** - Over-storage clean-up after 12 months. Size: M - Owner: Claude (the Terms of Service: Founder with the lawyer, F-11) - Deps: M6-TOPS-03, M4-SHA-02, F-11
  - _Status 2026-12-10: decided by the founder, NOT built (ED-81 amendment "Storage over the plan"). The prerequisites are built in 0.6.6: the day an organisation went over its plan's storage (`app.plan_usage.storage_over_since`), the monthly reminders, the full data export (M4-SHA-02). The earliest an organisation can reach 12 months over is 12 months after 0.6.6 reaches the Cloud._
  - _Status 2026-12-17: built and **switched off** (`STORAGE_CLEANUP_ENABLED=false`), unreleased (0.8.5; ED-94, AUDIT B.122, migration 0895). Only the Terms of Service (F-11) remain before switching it on. User guide [21](guides/21-plans-and-billing.md) "After 12 months over the limit". A legal hold is organisation-wide (the operator never sees an organisation's files)._
  - [ ] **The Terms of Service (F-11, the lawyer) state the rule before this is switched on:** after 12 months continuously over the storage of its plan, with warnings 30 and 7 days before, the oldest files are removed down to the limit, after a full data export has been offered; nothing else is deleted. The reminder mails already say "older files may be removed after advance warning" without a date.
  - [x] A daily job (worker, per tenant, inside `plan.limits-check` or its own queue) finds the organisations whose `storage_over_since` is 12 months old or more and which are still over the limit, on plans that are not invoiced (Enterprise: an operator task instead); it does nothing while `STORAGE_CLEANUP_ENABLED` is off (default off).
  - [x] The two warnings (30 days and 7 days before the removal day; notification `plan.storage_cleanup_warning`, in the app, by mail and on the banner) name the exact day, how many files and bytes would go, from the oldest, and the ways out (delete files, upgrade, download everything). A warning is never skipped: if the job was down, the removal day moves back until both were sent at the right distance. The monthly reminder names the day from month 11.
  - [x] The 30-day warning starts a full data export of the organisation (it never counts against storage) and keeps the archive downloadable until 30 days after the removal; the removal refuses to run unless that export finished.
  - [x] Removal: the oldest files first by upload date, until the stored bytes are at or under the limit and never further; only the stored object goes, the record stays with its name and size and "File removed on <date>: the organisation was over its plan's file storage"; each removal is audited (`attachment.removed_over_storage`); assets, people, custody, repairs and history are never touched.
  - [x] Never removed: files of an open repair or an unfinished stocktake, the signature of a check-out that is still open, the file of an import that has not finished, a file under an operator's legal hold, a file uploaded in the last 30 days. When these keep the organisation over the limit, nothing more is removed and the operator is told.
  - [x] Going at or under the limit at any time before the day (deleting files, upgrading, a bigger agreed quota) ends the period, cancels the pending removal and the next overage starts again from zero.
  - [x] Tests: the clock resets when back under; the warnings come first and are replay-safe; a missed warning moves the day; the exclusions; Enterprise and cancelled organisations are skipped; with the switch off nothing is removed; the export refusal; a removal crash half way is resumed without removing twice; isolation (one organisation's removal never touches another's).
- **M6-TOPS-06** - Help and support (Contact support from the app). Size: S - Owner: Claude (the support address and the help desk: Founder) - Deps: M6-TOPS-04
  - _Status 2026-12-11: built, unreleased (0.6.7; ED-83, AUDIT B.85, migration 0660). Founder's check: [m6-checklist.md](acceptance/m6-checklist.md) "Help and support"; user guide [25](guides/25-get-help.md)._
  - [x] Web: **Help and support** in the user menu (and the command palette) opens `/help`: the guides by title, the support address, Contact support (Question / Something is not working / Billing / Other and a message of 10-5000 characters; "You may reply to" read-only; the reference and "We reply by email" on success), and "If we need to look into your data" (Administrators get the link to Settings > Support access, anybody else "ask your Administrator"). Done in 0.6.7.
  - [x] Phone: a **Help and support** row on the Me tab with the support address (tap to email), the same Contact support form and the support access text (support looks in through the web app only). Done in 0.6.7.
  - [x] API: `POST /v1/support/requests` (self-service: browser or phone, never an API key or a support session; `Idempotency-Key`; `422`; 5 per person an hour, `429`), stored in `app.support_request` (FORCE RLS, exported with the data), audited (`support.request.created`), mailed through the outbox to `SUPPORT_EMAIL` (the organisation, the person and roles, the plan, the app and server versions, the user agent, the message; never a secret) with a confirmation to the person. Done in 0.6.7.
  - [x] One support address for the web, the phone and the API (`packages/schemas/src/support.ts`, a placeholder until the domain is decided). Done in 0.6.7.
  - [ ] The real support address and a help desk (a shared mailbox or Zoho Desk / Freshdesk): Founder (FOUNDER-TODO).
  - [x] Link the guides once they are published. Done in 0.6.8 (founder 2026-12-11; ED-83 amendment, AUDIT B.89): every customer guide on the web Help page links to the public website (`${NEXT_PUBLIC_SITE_URL}/help/<slug>/`, a new tab), the list is `GUIDES` of `@assettracker/schemas` (a test fails when a guide has no entry), the phone's Help and support has a Guides row, the site's Contact and Help pages link Help and support in the app.
  - [x] Operator console: a read-only "Support requests" list. Done in 0.6.8 (founder 2026-12-11; ED-58 and ED-83 amendments, AUDIT B.89, migration 0700): filters by organisation, subject and days, newest first, pages, a drawer with the whole message, read from the control-plane copy `identity.support_request_lookup` the api writes with each message (the console never reads the tenant table); `GET /v1/operator/support-requests`.
- **M6-TOPS-07** - Time zones: the organisation's day, mails at 08:00 local, a person's own zone. Size: M - Owner: Claude - Deps: M4-TOPS-03, M2-LOAN-03
  - _Status 2026-12-11: built, unreleased (0.6.9; founder decision 2026-12-11; ED-84, AUDIT B.91, migration 0740). Founder's check: [m6-checklist.md](acceptance/m6-checklist.md) "Time zones"; user guides [12](guides/12-set-up-your-organisation.md), [7](guides/07-people-and-logins.md), [4](guides/04-run-a-loaner-day.md), [14](guides/14-software-licences.md), [16](guides/16-reports.md)._
  - [x] The organisation's time zone (`app.tenant.time_zone`, IANA; existing organisations `Asia/Kolkata`): Settings > Organisation and the set-up guide's first step (a searchable list with the UTC offset), audited; a new organisation (sign-up, Create an organisation, the operator's Create organisation) takes the creating browser's zone, else `Asia/Kolkata`. Done in 0.6.9.
  - [x] "Today", overdue, due today, expiry and warranty alerts, due-date checks and defaults, stocktake rows, reports and dashboard (days, weeks, months, date filters), the Home trend and exports' dates follow the organisation's day; dates without a time are calendar days, never shifted. Done in 0.6.9.
  - [x] The daily mails (loan alerts, expiry alerts, the digest, the plan limits notices) at about 08:00 in each organisation's zone, once per local day (hourly producers, `app.daily_job_run`). Done in 0.6.9.
  - [x] A person's own zone ("Same as the organisation" or a zone) on Account > Security and the phone's Me tab (`PATCH /v1/auth/me`); the web, the phone and the mails to the person show times in it; `GET /v1/auth/me` returns `effective_time_zone`. Done in 0.6.9.
  - [ ] Later: a configurable mail hour; per-location zones.


### E6.3 Billing and entitlements

- **M6-BILL-01** - Razorpay plans and checkout (decision 33, was Stripe). Size: L - Owner: Both - Deps: F-17, M6-TOPS-01
  - _Status 2026-12-10: built, unreleased (0.6.3; ED-79, AUDIT B.79, migration 0560), in test mode; live mode waits on the founder (live keys, the live webhook, prices F-23). Founder's check: [m6-checklist.md](acceptance/m6-checklist.md) "Razorpay test mode"; runbook [razorpay.md](engineering/razorpay.md)._
  - [x] Checkout, idempotent webhook handler (signature verified, replay safe). Done in 0.6.3: `POST /v1/plan/checkout` creates a Razorpay subscription and Razorpay Checkout opens in the web; `POST /v1/plan/checkout/confirm` verifies the signature in constant time against our own subscription and fetches it on its recorded plan; `POST /v1/billing/razorpay/webhook` checks the signature over the raw body, records each event id once and applies the fetched state (out-of-order safe); sign-up and Create an organisation on a paid plan pay first (`202`).
  - [x] Plans in test mode, with the price set outside the code: the CLI `billing:razorpay-sync-plans` (paise, `--dry-run`) creates the Razorpay plans of Starter and Pro, monthly and yearly, and prints the `RAZORPAY_PLAN_*` settings; Free and Enterprise have no Razorpay plan (Free costs nothing, Enterprise is invoiced, M6-BILL-05). The opt-in live check passed 17 of 17 against the test account on 2026-12-10.
  - [x] Customer portal: Razorpay has none for subscriptions; Settings > Plan and billing is the portal (the card subscription, Update the payment method through Razorpay's page, Cancel subscription, invoices).
  - [ ] Prices (F-23) and the plans in live mode; live keys, `PAYMENT_PROVIDER=razorpay` and the live webhook on the Cloud (👤).
  - _Re-plan 2026-12-02:_ payment provider is a founder decision (F-17): Stripe, Razorpay for India, or both; the story applies to the chosen provider behind the same `EntitlementSource`.
  - _Decided 2026-12-10 (decision 33):_ **Razorpay** (subscriptions, checkout, webhooks); the fake provider of ED-77 is replaced by it behind the same `PaymentProvider` seam.
- **M6-BILL-02** - Entitlements and active-asset meter. Size: L - Owner: Claude - Deps: M6-BILL-01, M4-LIC-02
  - _Status 2026-12-09: built, unreleased (0.6.1; ED-77, AUDIT B.77, migration 0510), except the payment provider (F-17)._
  - [x] `EntitlementSource` backed by active Stripe subscription items; usage meter counts active assets (retired/disposed excluded) and enforces the Free limit with a clear UX; module flags checked identically to the Self-hosted licence path. Done in 0.6.1: `DbEntitlementSource` over `identity.tenant_plan` and the one plan table (`control-plane/plans.ts`); a card plan is a plan row written by the checkout (the fake provider until F-17); the meter excludes retired, disposed and archived assets; `403 plan-limit-reached` on every write that adds, the 90 % banner, Settings > Plan and billing; module flags (`@PlanModule`, `x-plan-module`).
- **M6-BILL-03** - Plan changes, dunning and tax. Size: M - Owner: Both - Deps: M6-BILL-01
  - _Status 2026-12-10: card parts built, unreleased (0.6.3; ED-79, AUDIT B.79); tax configuration is the founder's in Razorpay._
  - [x] Upgrade/downgrade (without proration: founder question, ED-79 question 2), failed-payment dunning and grace, invoices. Done in 0.6.3: Change plan is a new subscription, the old one cancelled at once, the unused days not refunded (said on the screen); a failed renewal (`pending` / `halted`) keeps the plan for `BILLING_PAYMENT_GRACE_DAYS` (7) while Razorpay retries, notifies the Administrators (`plan.payment_failed`) and offers Razorpay's page to update the payment method, then the Free limits; Cancel subscription at the end of the paid period; `GET /v1/plan/invoices` lists Razorpay's invoices with their hosted pages.
  - [x] "No minimum band" and "retired assets don't count" verified by tests (ED-77 parity matrix; the Razorpay e2e on a card plan). The soft limit on paid card plans (ED-77 question 3) built: 30 days, up to 20 % over.
  - [x] Audit log retention by plan (ED-77 question 4, ED-73): done in 0.6.6 (ED-81): the plan sets the longest retention (Free 1 month, Starter 12, Pro 36, Enterprise as agreed), the organisation chooses less, never more ("Available on Pro"); a smaller plan applies only after 30 days' notice to the Administrators (notification, email, banner), then the purge; existing organisations start from 36 months.
  - [x] Paid but unfinished sign-ups (ED-79 question 5): done in 0.6.6 (ED-81): after 7 days the daily `billing.unfinished-signups` job cancels the Razorpay subscription and refunds the payment in full (or leaves an operator's task), mails the person, audited; the operator console lists them with Mark refunded.
  - [ ] Proration (later, if the founder wants it; ED-79 question 2).
  - [ ] Tax configuration: the GSTIN and GST settings in the Razorpay dashboard before live mode (👤; ED-79 question 4).
- **M6-BILL-04** - Entitlement parity tests. Size: S - Owner: Claude - Deps: M6-BILL-02
  - [x] One test matrix runs the same feature-flag assertions against the Stripe source and the licence source; asset-limit and read-only behaviours match the specified rules. Done in 0.6.1 (ED-77): the matrix runs against a card plan (fake checkout), an operator-invoiced plan and Free, unit (`entitlements.test.ts`) and e2e (`test/billing/plans.e2e.test.ts`, direct and pooled); the licence source joins when the Self-hosted edition is built.
- **M6-BILL-05** - Operator-managed plans for invoiced customers (plan decision 31, 2026-12-07). Size: S - Owner: Claude - Deps: M6-BILL-02, M4-TOPS-01
  - _Status 2026-12-09: built, unreleased (0.6.1; ED-77, AUDIT B.77)._
  - [x] Operator console: a **Plan** action per organisation sets the plan (Free, Starter, Pro, Enterprise), how it is paid (card self-service / invoiced by us), limit overrides (e.g. active assets) and add-ons (e.g. SAML), contract start and end dates and a note (invoice / PO number); every change in the operator audit log. Done in 0.6.1: `GET`/`PUT /v1/operator/organisations/{id}/plan`, the Plan dialog, `operator.organisation.plan_set` with before and after.
  - [x] The entitlement source honours an operator-set plan exactly like a paid one; the organisation's billing page shows "Your plan is managed by your account manager" with no card form; a reminder to the operator before the contract end; after the end without renewal, the Free limits after a grace period. Done in 0.6.1: the parity matrix; the daily `billing.contract-check` job (30 and 7 days, the lapse recorded once; `cli plans:contract-check`); the Free limits worked out on every read after `PLAN_GRACE_DAYS`.
  - [x] No invoices are generated by the product (the accounting tool or the payment provider's invoicing does that).

### E6.4 Capacity

- **M6-MON-04** - Load test and capacity model. Size: M - Owner: Claude - Deps: M6-INF-03
  - [x] Load tests approximate one cell at 500 active tenants, 2M assets and 100 requests/s sustained; capacity limits and cost per 1,000 assets and per tenant are measured for the gross-margin model.
  - _Done 2026-12-17 (released in 0.8.5; AUDIT B.118):_ `loadtest/` (k6, an imitated 4 vCPU / 8 GB server, 402 organisations and 1.8M assets, the request mix, sign-in bursts and floods, a CI smoke on demand) and [engineering/capacity.md](engineering/capacity.md). One 4 vCPU / 8 GB server serves about 50 requests/s well (about 250 organisations at the planning ratio), not the 100 of the target; 8 vCPU / 16 GB is estimated for the launch, not measured. Fixed: `DB_POOL_MAX` 20, `503` + `Retry-After` on an overloaded pool, PgBouncer pool 24 for the Cloud. To repeat on the real server before the first pilot customer.

### E6.5 Security and compliance

- **M6-SEC-02** - External penetration test. Size: L - Owner: Both - Deps: M6-SEC-01, F-21
  - [ ] Scope document (tenant isolation first, then auth, files, webhooks, import) delivered to the vendor with two test tenants; test runs on staging; all critical/high findings fixed and retested; zero open cross-tenant findings before launch.
- **M6-SEC-03** - DAST, WAF and hardening. Size: M - Owner: Claude - Deps: M6-INF-03
  - [ ] Nightly DAST against staging; WAF managed rules and bot control on CloudFront; ASVS L2 checklist complete; CSP/HSTS verified.
  - _Progress 2026-12-17 (released in 0.8.5, ED-92, AUDIT B.119):_ done without an account: an enforcing CSP with per-page script hashes for the web app, the website and the docs (SR-16), HSTS/CORP/Permissions-Policy reviewed, the production web image `web-static`, every container read-only, non-root, without capabilities and with `no-new-privileges`, nightly OWASP ZAP (baseline + API scan) against a local production-like stack (`.github/workflows/dast.yml`), the ASVS L2 table re-walked (security-review-2026-12.md section 4). Left: DAST against staging once it exists (M6-INF-03), the WAF and bot control at the Cloud edge, CSP/HSTS checked on the real domain, each payment provider's real checkout under the policy.

### E6.6 SSO add-on and OIDC login

- **M4-SHA-01** - Built-in OIDC login. Size: L - Owner: Claude - Deps: M1-AUTH-03
  - [ ] Admin configures Google, Microsoft or a generic OIDC provider (discovery URL, client id/secret envelope-encrypted); login via authorization code + PKCE; account linking by verified email; just-in-time user creation optional and role-mapped.
  - [ ] Works in the web app and for the mobile app (system browser); security tests for state/nonce, redirect-URI validation and email-verification claims.
  - _Re-plan 2026-12-02:_ moved from M4 to M6 (Google/Microsoft sign-in for the Cloud edition); pull it into the Cloud beta if a design partner needs it; the generic-OIDC set-up for self-hosted installs is built with that edition.
  - _Built for the Cloud 2026-12-18 (released in 0.8.7; ED-98, AUDIT B.130):_ Google and Microsoft on the web (code + PKCE, state, nonce, ID token checked on the server; linking by verified email only, Microsoft only with `xms_edov`; link and unlink in Account > Security; state/nonce/audience/expiry/signature/issuer tests against a stand-in provider). Provider keys from the environment, not an admin screen. Not yet: the mobile app (needs `expo-auth-session`), just-in-time users of an organisation (sign-up creates a new organisation or joins an invitation), the generic provider (self-hosted).
- **M6-SSO-01** - SAML via the SSO vendor. **Moved to v1.1** (founder decision 2026-12-22; M6-SSO-02 and -03 with it). Size: L - Owner: Claude - Deps: M1-TEN-08, F-18
  - [ ] SSO behind an adapter (vendor swappable); per-tenant SAML connection setup, JIT provisioning with role mapping, domain verification, enforce-SSO setting; entitlement-gated (Pro add-on, Enterprise included).
- **M6-SSO-02** - SCIM directory sync (Could). Size: L - Owner: Claude - Deps: M6-SSO-01
  - [ ] Directory sync add-on provisioning/deprovisioning users and groups through the vendor; deprovisioned users lose sessions immediately.
- **M6-SSO-03** - SSO admin UI and docs. Size: M - Owner: Both - Deps: M6-SSO-01
  - [ ] Guided setup with IdP-specific instructions (Entra ID, Google Workspace, Okta) and a test-login step; per-connection add-on shown in billing.

### E6.7 Mobile launch

- **M6-MOBL-01** - App Review demo tenant. Size: M - Owner: Claude - Deps: M6-TOPS-01
  - [ ] Permanent Cloud demo tenant with a non-expiring, no-MFA reviewer account, resettable and free of real data; reviewer notes and setup QR prepared.
    Built in 0.8.5 (unreleased, ED-95, AUDIT B.123): `node dist/cli/main.js demo:review-tenant` creates and resets the organisation (`--reset`, `--new-password`, `--sheet` writes the printable QR and label sheet); fake data only; the reviewer (Asset manager) has no MFA whatever the policy, never expires, cannot create organisations, change billing or the plan, invite people, make API keys or delete the organisation; the optional nightly reset (`APP_REVIEW_NIGHTLY_RESET`); reviewer notes in [store-readiness.md section 6](engineering/store-readiness.md). **Remains:** run it on the Cloud service and paste the notes and password into App Store Connect and Play Console (FOUNDER-TODO section 3).
- **M6-MOBL-02** - Store submission. Size: L - Owner: Both - Deps: M3-QA-02, M6-MOBL-01, F-24
  - [ ] Apple 4.8 and account-deletion decisions implemented in the app; listings, screenshots, privacy forms, support/privacy URLs submitted for both stores; approved builds released (public or unlisted distribution).
  - [x] Account deletion (Apple 5.1.1(v), Google Play's deletion policy, DPDP Act; client requirement 11). Done in 0.6.5 (unreleased, ED-80, AUDIT B.81): **Delete my account** on the phone (Me) and the web (Account > Security), password plus TOTP when enrolled, switched off at once and erased after 7 days by the scheduler (ED-62's erasure), cancellable from the email; "all my logins" by a confirmation link each; the only Administrator refused (`409 last-administrator`); an Administrator's Delete account in Users; the public page `/delete-account` (draft text). **Remains:** the lawyer's text, the final URL on the marketing site and the support mailbox (F-11, F-31, F-03, F-27), then `extra.links.deleteAccount` and the Play Console's deletion URL; organisation self-deletion (ED-80 question 2).
- **M6-MOBL-03** - Push notifications (Should, Cloud only). Size: M - Owner: Claude - Deps: M6-MOBL-02
  - [x] Expo push via the worker with tenant-scoped device tokens removed on logout/revocation; payloads contain ids and generic text only; opt-in per user.
    Done in 0.8.5 (unreleased, ED-95, AUDIT B.123): the Phone setting in Me (off by default; the permission asked only when turned on), `/v1/auth/push-device` (one token per sign-in session, FORCE RLS), removed on sign-out, revocation, account deletion, erasure and DeviceNotRegistered; the worker sends through Expo (100 per request, retries, receipts); a Phone column in the notification preferences; `PUSH_ENABLED` off by default. Tested against a fake Expo push server. **Remains:** real delivery on a development or store build (Expo Go on Android cannot receive remote push since SDK 53): an Expo account, the EAS project id and the FCM/APNs credentials (FOUNDER-TODO).
- **M6-MOBL-04** - Production OTA channel. Size: S - Owner: Both - Deps: M3-QA-03
  - [ ] Staged rollout staging to production channel with signed updates, fixes only; rollback procedure rehearsed.

### E6.8 Go-to-market and launch

- **M6-GTM-01** - Public docs, pricing and migration content. Size: L - Owner: Both - Deps: M5-API-04, F-23, F-25
  - [ ] Public docs site, changelog, pricing page ("no minimum band", "retired assets don't count", API on every tier), "Migrate from Snipe-IT" guide, Google Admin import guide; comparison pages reviewed for facts and legal.
  - Progress (2026-12-11, unreleased in 0.6.7, AUDIT B.84): the public website `apps/site` is built: home, features,
    pricing page (no minimum, retired assets don't count, API on every plan; limits from the API plan table, provisional
    prices), security and privacy, help (every customer guide of `docs/guides`, including "Move from Snipe-IT" and the
    Google Admin import, rendered at build time), contact, privacy policy and terms drafts for the lawyer, the public
    delete-account page, sitemap and robots; the name, domain and company are settings (`apps/site/site.config.ts`).
    Left: hosting and the domain (F-25), the logo (F-15), the lawyer's texts (F-11, F-31), a changelog page,
    comparison pages, the developer docs on the site (ED-76).
- **M6-LAUNCH-01** - Launch readiness review. Size: M - Owner: Both - Deps: all M6 stories except LAUNCH-02
  - _Status 2026-12-17: the checklist is written, [engineering/launch-checklist.md](engineering/launch-checklist.md); the review itself happens when the items close._
  - [ ] Go/no-go checklist covering pen-test closure, restore drill, store approval, billing in live mode, status page, support readiness, DPA and legal pages; open risks accepted in writing.
- **M6-LAUNCH-02** - M6 founder acceptance (UX). Size: S - Owner: Founder - Deps: M6-LAUNCH-01
  - [ ] Founder completes the exit-criteria script as a new customer, end to end, including a real payment refund test.

---

## 7a. Self-hosted edition (later, on demand)

**Postponed 2026-12-02 (plan decision 29): built only if customers ask.** These were the M4 stories of the 2026-11-17 plan; they are kept, not deleted, under their original IDs. The codebase already keeps the dependency adapters (storage, mail, keys, entitlements), so nothing built is wasted. When the edition is scheduled, the goal and exit criteria below apply, and the stories that moved to the Cloud beta (M4-REL-03, M4-SHA-02, M4-SHA-04, M4-DB-01, M4-DB-02) and M6 (M4-SHA-01) are already done. Founder tasks F-12, F-13 and F-14 start only then.

**Goal (when built).** Ship the single-tenant edition as a verified, signed, upgradable Docker Compose bundle that a customer can install in under 30 minutes on a Linux host, with offline licence verification and no mandatory phone-home.

**Exit criteria (when built).** On a clean Linux VM the founder follows only the install guide: pulls signed images from the licence-gated registry, supplies a licence file and TLS certificate, runs `install.sh`, logs in as the bootstrapped Owner, imports a spreadsheet, scans with the Expo app via a setup QR, then runs `upgrade.sh` to a newer release without data loss. CI proves the same automatically: a fresh install, an N-2 to latest upgrade with seeded data, the licence state machine (valid, 90% warning, expiring, grace, read-only, tampered, unknown `kid`, clock rollback) and the mobile TLS test. At least one customer is running it on their own host.

**Epics:** E4.1 Bundle and adapters (BND) - E4.2 Licence system (LIC) - E4.3 Release engineering and tests (REL) - E4.4 Self-hosted docs and acceptance (SHA). 17 stories.

**Not in the first Self-hosted release (v2, per plan decision 27):** Helm chart, air-gapped install, self-hosted SAML/SCIM via Keycloak, Vault/KMS key adapter; push relay is v1.1.

### E4.1 Bundle and adapters

- **M4-BND-01** - Self-hosted adapters and secrets. Size: M - Owner: Claude - Deps: M1-PLAT-08, M2-FILE-01
  - [ ] `KeyProvider` master key from a Docker secret file; `SecretsProvider` from env/secret files; `EntitlementSource` reads the licence (M4-LIC-01); `PushAdapter` is a no-op; S3-compatible and local-filesystem storage both verified in the bundle.
  - [ ] Key rotation procedure (re-wrap data keys) tested; loss of the master key is documented as unrecoverable for encrypted credentials.
- **M4-BND-02** - Observability for operators. Size: S - Owner: Claude - Deps: M1-OPS-01
  - [ ] JSON logs to stdout, Prometheus `/metrics` on an internal port, optional OTLP exporter via env; `support-bundle.sh` collects redacted logs, versions, config (secrets stripped) and licence status.
- **M4-BND-03** - First-run bootstrap. Size: M - Owner: Claude - Deps: M1-TEN-09, M4-BND-01
  - [ ] `migrate` seeds exactly one tenant (`CONTROL_PLANE_MODE=local`, cell `local`) and the Owner from `ADMIN_EMAIL`, using the same `bootstrapTenant` as Cloud; idempotent on restart.
  - [ ] Owner receives a setup link by SMTP (or a one-time console link when SMTP is unconfigured) and is forced through MFA enrolment per tenant setting.
- **M4-BND-04** - Compose bundle. Size: L - Owner: Claude - Deps: M4-BND-03, M1-REPO-03
  - [ ] Versioned bundle: `docker-compose.yml`, `.env.example`, `Caddyfile`, profiles `bundled-db`, `bundled-storage`, `scan`; services caddy, api, worker, scheduler, migrate, postgres 18, PgBouncer 1.26.1+ (transaction mode, `max_prepared_statements` set), redis, minio, clamav; images by digest, no dev targets or bind-mounted sources.
  - [ ] Only `caddy` publishes ports; containers run non-root with read-only root filesystems where possible; secrets as files.
  - [ ] Bring-your-own Postgres 16/17/18 (`PGBOUNCER_UPSTREAM_URL`, `MIGRATOR_DATABASE_URL`) and bring-your-own S3 documented and tested in CI (matrix 16 and 18 minimum).
  - [ ] Minimum host (4 vCPU, 8 GB RAM, about 10k assets) verified by a load test.
- **M4-BND-05** - `caddy-web` image. Size: L - Owner: Claude - Deps: M1-WEB-10, M4-BND-04
  - [ ] Caddy image with the static export baked in, SPA fallback, `/v1` reverse proxy, security headers with CSP using build-time script hashes, HSTS.
  - [ ] TLS modes: customer certificate (default), public ACME (plus a DNS-plugin build), `tls internal` (evaluation only, clearly labelled).
  - [ ] Browser tests (Playwright) pass against each TLS mode; headers asserted.
- **M4-BND-06** - Operator scripts. Size: M - Owner: Claude - Deps: M4-BND-04
  - [ ] `install.sh` (preflight: Docker 24+, Compose v2, ports, disk, RAM, DNS), `upgrade.sh` (version check against N-2, backup prompt, migrate, health gate, rollback by digest), `backup.sh`/`restore.sh` (pg_dump + object store + master key reminder), `support-bundle.sh`.
  - [ ] A scripted restore drill on a clean host reproduces data exactly; documented timings.

### E4.2 Licence system

- **M4-LIC-01** - Licence format and verifier. Size: L - Owner: Claude - Deps: M4-BND-01
  - [ ] Compact JWS signed EdDSA (Ed25519) with a `kid` header carrying customer, edition, asset-band limit, enabled modules, expiry, support tier; verified offline with `jose`/Node crypto and embedded public keys (multiple kids for rotation).
  - [ ] Tampered payload, wrong key, unknown `kid` and malformed tokens are rejected with distinct errors; verified at boot and daily by the scheduler.
- **M4-LIC-02** - Enforcement states. Size: M - Owner: Claude - Deps: M4-LIC-01
  - [ ] State machine: ok, warning at 90% of asset limit, warning 30 days before expiry, grace for 30 days after expiry, then read-only; never lockout of export; Community licence (250 assets, core features only) supported.
  - [ ] Clock-rollback detection (monotonic high-water mark) does not extend a licence; asset-limit counts exclude archived/disposed assets.
  - [ ] Read-only mode blocks writes with a clear problem type while reads, login and export still work; full state table covered by tests (also run in the PR pipeline).
- **M4-LIC-03** - Licence issuing tool and key custody. Size: M - Owner: Both - Deps: M4-LIC-01, F-12
  - [ ] Offline CLI (founder-run) issues licences from a customer record; signing key never in the repo or CI; documented rotation and revocation story (expiry-based, since no phone-home).
  - [ ] Issues the Community licence template and a 30-day evaluation licence.
- **M4-LIC-04** - Licence UI and notices. Size: M - Owner: Both - Deps: M4-LIC-02
  - [ ] Admin screen shows customer, edition, limits, usage, expiry, state, and an upload-new-licence action (hot reload without restart); warnings appear as in-app banner and email to Owners.

### E4.3 Release engineering and tests

- **M4-REL-01** - Release pipeline. Size: L - Owner: Claude - Deps: M1-CI-04, M4-BND-05
  - [ ] A semver tag on a commit that passed staging promotes the backend digest (no rebuild) and builds `caddy-web` from the same commit; both pass the Trivy gate, get an SBOM and are signed with cosign v3 key-based (`--key`); the public key ships in the bundle for offline verification.
  - [ ] Release notes and an upgrade guide are generated from templates and attached; the pipeline never blocks the main (dev) track.
- **M4-REL-02** - Licence-gated registry. Size: M - Owner: Both - Deps: M4-REL-01, F-13
  - [ ] Private registry supporting OCI 1.1 referrers (signatures verifiable); per-customer pull credentials issued by the licence tool, revocable; documented `cosign verify` commands.
- **M4-REL-04** - Fresh-install test. Size: M - Owner: Claude - Deps: M4-BND-06
  - [ ] CI job installs the bundle on a clean ephemeral Linux host and runs the smoke flow (login, import, scan resolve, export, licence page); install time under 30 minutes recorded.
- **M4-REL-05** - N-2 to latest upgrade test. Size: L - Owner: Claude - Deps: M4-REL-03
  - [ ] Installs each supported prior release (N-2, N-1) with seeded data, upgrades to the candidate, then reruns the isolation suite, the smoke flow and the licence state checks.
  - [ ] Pre-release tags (for example 0.1 to 0.3) are cut early so the test is not vacuous before three real releases exist.
- **M4-REL-06** - Mobile TLS test. Size: M - Owner: Both - Deps: M4-BND-05, M3-MOB-03
  - [ ] Expo app tested against a customer-supplied cert chained to a private CA and against `tls internal`; the latter is expected to fail on Android without MDM-installed trust and the docs say so.

### E4.4 Self-hosted docs and acceptance

- **M4-SHA-03** - Operator documentation set. Size: L - Owner: Claude - Deps: M4-BND-06
  - [ ] Install, upgrade, backup/restore, TLS modes, BYO Postgres/S3, licence management, shared-responsibility matrix, hardening guide (non-root, firewall, only 80/443), troubleshooting, supported-versions policy (N-2).
  - [ ] Docs verified by following them verbatim on a clean host (M4-SHA-06).
- **M4-SHA-06** - M4 founder acceptance (UX). Size: S - Owner: Founder - Deps: all M4 stories, F-14
  - [ ] Founder installs on a clean VM using only the docs, upgrades once, restores a backup, and signs off; at least one external partner has completed an install.

---

## 8. Founder-only tasks (human track)

These cannot be done by Claude and several have long external lead times, so their **start-by** date is earlier than the milestone that needs them. "Start by" is the latest start that still avoids blocking the story; start earlier when cheap.

| ID | Task | Start by | Needed before | Lead time / notes | Blocks |
|---|---|---|---|---|---|
| F-01 | GitHub organisation and repository, 2FA on all accounts, branch protection and required checks, Actions enabled | Sprint 0 | M1 start | Hours | S0-REPO-01, M1-CI-01 |
| F-02 | Dev environment and test hardware: Docker Desktop, Node 24, pnpm; USB keyboard-wedge barcode scanner (and optionally Bluetooth), a label printer or laser printer plus label sheets (Avery 5160 / A4 3x8 / 2x1 roll), one low-end Android phone, one older iPhone, a current phone of each OS | Order during M1 | M2-TAG-04 (hardware), M3-QA-01 | 1-2 weeks shipping | M2 acceptance, M3 device matrix |
| F-03 | Working product name, domain registration and DNS provider, business email on the domain | Sprint 0 (working name); final name/trademark check by M3 | Apple/Google org enrollment (M2); the final domain before the Cloud beta (M4: `WEB_BASE_URL` is printed on every label) | Domain: same day; trademark search: days | F-05, F-06, F-07, M4-CLD-01, M6 launch |
| F-04 | Confirm legal entity, bank account, business address, tax IDs exist (prerequisite for D-U-N-S, store org accounts, Stripe) | Sprint 0 | M1 end | If an entity must be formed: weeks | F-05, F-06, F-07, F-17 |
| F-05 | Request a D-U-N-S number for the legal entity (free) | Start of M1 | Apple/Google enrollment in M2 | Can take weeks (verify current turnaround) | F-06, F-07 |
| F-06 | Apple Developer Program organisation enrollment (needs entity, D-U-N-S, website, domain email) | Start of M2 | M3 week 1 (TestFlight internal builds) | Verification can take 1-2+ weeks | M3-MOB-02 |
| F-07 | Google Play Console organisation account; check current closed-testing requirements for new accounts and plan for them | Start of M2 | M3 week 1 (internal testing) | Verification days to weeks | M3-MOB-02 |
| F-08 | Expo account (free). The free plan covers the M3 builds (TestFlight / Play testing) and over-the-air updates within its usage limits; nothing is paid for M3 or the Cloud beta. Only **code signing** of over-the-air updates needs the EAS Production plan (about $199/month, docs.expo.dev/eas-update/code-signing, checked 2026-12-03). Founder decision at M6, options: unsigned updates on the free or Starter plan ($19/month), signed updates on Production ($199/month), our own signed update server in our cloud (hosting cost only), or no over-the-air updates (every fix through store review). The minimum-client-version ("please update") check is our own server code and costs nothing | Start of M3 | M6-MOBL-04 (decision); M3-MOB-02 (account) | Immediate | OTA, signed updates |
| F-09 | Sample data: a real (anonymised) Google Admin ChromeOS device export and a real asset spreadsheet from the founder or a friendly organisation | Start of M2 | M2-IMP-06, M2-IMP-09 | Depends on contacts; ask early | Import acceptance |
| F-10 | Design-partner recruitment: target list of 30, discovery interviews using the decision-20 questions, commit 5-10 partners (K-12/nonprofit/SMB IT, at least some with Google Admin and some currently on Snipe-IT) | List during M1, outreach during M2-M3 | Signed partners by start of M4 (the Cloud beta; plan decision 29) | Weeks; partners need a pilot window | M4-SHA-05, M4-CLD-04 |
| F-11 | Legal documents with lawyer review: Terms of Service, Privacy Policy (India DPDP Act; F-31), DPA template, subprocessor list, design-partner agreement, security disclosure policy; **the Terms of Service must state the over-storage rule (founder 2026-12-10, ED-81): after 12 months continuously over the storage of the plan, with warnings 30 and 7 days before, the oldest files are removed down to the limit after a full data export is offered (M6-TOPS-05)**; the self-hosted commercial licence/EULA and Community licence terms only when that edition is built | Engage lawyer now (during M3) | First partner sign-in on the Cloud beta (M4) | 2-6 weeks incl. review | M4-SHA-05, M4-CLD-03, M6-SEC-04 |
| F-12 | Generate and secure the licence-signing (Ed25519) and cosign key pairs: offline or hardware-backed custody, encrypted backups in two places, written rotation plan | When the Self-hosted edition is built (postponed, plan decision 29) | M4-LIC-03, M4-REL-01 | Days; losing the key forces a re-issue to every customer | Licence issuing, signed releases |
| F-13 | Distribution accounts: private container registry (GHCR org or ECR) with per-customer credentials, docs hosting (the support@ mailbox moved to F-27, needed for the Cloud beta) | When the Self-hosted edition is built (postponed) | M4-REL-02 | Hours | M4 release |
| F-14 | A clean Linux VM (and ideally one partner-like host) for manual install and upgrade rehearsals | When the Self-hosted edition is built (postponed) | M4-SHA-06 | Hours | M4 acceptance |
| F-15 | Brand assets: logo, app icon, colour approval, store screenshots source | M3 | M6-MOBL-02, M6-GTM-01 | Design time | Store listing, docs site |
| F-16 | Cloud account: AWS organisation (India region, ap-south-1) with separate accounts, root MFA, billing alarms, budget, support plan; seek startup credits (or another provider with managed Postgres in India: founder decision) | Now (during M3) | M6-INF-01 (Cloud beta) | Account setup days; credits weeks | All Cloud beta infrastructure |
| F-17 | Payment provider: decide Stripe, Razorpay (India) or both; account with business verification, tax (GST) settings, bank payout | Decide during M4; account by start of M5 | M6-BILL-01 | Verification days to weeks | Billing |
| F-18 | SSO/SCIM vendor (WorkOS or alternative): evaluate and negotiate volume pricing; keep the add-on priced above vendor cost | Evaluate in M5, sign in M6 | M6-SSO-01 | Sales cycle days to weeks | SAML/SCIM add-on |
| F-19 | Email provider: Amazon SES production access request (or another provider) and domain authentication (SPF/DKIM/DMARC) | During M3 | M6-INF-05 (Cloud beta) | Days; can be rejected and resubmitted | Cloud email |
| F-20 | Compliance automation platform and auditor selection (SOC 2 Type I at GA, Type II window after) | Start of M5 | M6-SEC-04 | Weeks to engage an auditor | Trust page, Type I |
| F-21 | External penetration test: select vendor, scope (multi-tenant isolation first), budget, book a slot | Book at start of M5 | M6-SEC-02 | Vendor queues are commonly 4-8 weeks | Launch |
| F-22 | Monitoring and ops accounts: error tracking (Sentry), metrics (Grafana Cloud or Datadog), uptime checks, status page, on-call paging to the founder's phone | Start of M4 | M6-MON-01 (Cloud beta) | Hours | Monitoring |
| F-23 | Pricing validation with design partners in the Cloud beta (willingness to pay vs Snipe-IT hosted, self-host demand, which decides whether the Self-hosted edition is built) and the final pricing decision | Interviews through M4-M5 | M6-GTM-01, M6-BILL-01 | Needs partner data | Pricing page |
| F-24 | Store listing work: descriptions, screenshots, privacy policy and support URLs, age rating, privacy/data-safety answers, reviewer notes; the drafts, sizes and the founder's list are in `docs/engineering/store-readiness.md` (M3-QA-02, 2026-12-03), including three decisions: how a person asks for account deletion (with F-11), iPad supported or not, public or unlisted; the store page URLs go into `app.json` `extra.links` once live | Draft during M3, finish in M6 | M6-MOBL-02 | Review cycles can take days per round | App approval |
| F-25 | Marketing site and docs-site domain/hosting, comparison-page legal review | M4 (docs), M6 (marketing) | M6-GTM-01 | Days | Launch |
| F-26 | Acceptance sessions: block time at the end of each milestone for `Mn-UX-01` and run it with real data | Each milestone end | Milestone close | Half to one day each | Milestone close |
| F-27 | Support operations: support@ inbox, response targets, incident communication templates, on-call plan | Before M4 (the Cloud beta) | M6-GTM-02 (Cloud beta) | Days | Cloud beta, launch |
| F-28 | Business insurance (cyber/tech E&O) before paid Cloud customers; consider it before partner data is on the Cloud beta | M4 | M6 launch | Days to weeks | Launch |
| F-29 | Decide interim security review before design partners put real data on the Cloud beta (M4) (see section 12, question 2) | End of M3 | M4-SHA-04 | Decision only | M4 |
| F-30 | Decide product name and primary colour before M3 store testing (placeholders "Asset Tracker" and blue #2A55D6 / #7AA2FF, the primary colour has been a teal placeholder since v0.2.7; see `docs/design/design_system.md` section 11) | M3 start | M3-MOB-02 (first TestFlight and Play internal builds) | Decision only; a rename touches one config | M3-MOB-02, M3-QA-02 |
| F-31 | Data protection (India DPDP Act 2023 and its Rules) with the lawyer (F-11): confirm our role (processor for customer organisations, deciding party for our own sign-up data), privacy notice, breach-reporting steps, grievance contact, retention periods | Now (during M3) | First partner sign-in on the Cloud beta (M4) | Weeks incl. review | M4-CLD-03 |

---

## 9. Cross-cutting: security, tenancy, CI gates, observability

### 9.1 Standing rules (apply to every story from M1)

1. Tenant data is reached only through `withTenantTx` and `TenantRepository`; the driver is importable only inside `tenancy`.
2. Every tenant table is created with `createTenantTable`, passes the schema lint, and is covered by the two-tenant harness before merge. No exceptions; a table that cannot be tenant-scoped is classified `non-tenant` with a written reason.
3. Every route is registered with the route-replay harness and declares a permission; every state-changing route writes audit and outbox rows in the same transaction.
4. Job payloads carry ids only; handlers run inside a tenant transaction.
5. Migrations are expand/contract; a backfill iterates tenants and sets the tenant context per run (FORCE makes an unscoped owner see 0 rows).
6. Never cut (plan 5.1/5.4): RLS and the isolation harness, the audit log, the external pen test, backups with a tested restore.

### 9.2 Tenancy and security stories (where they live)

| Concern | Story | Milestone |
|---|---|---|
| Policy form `NULLIF(current_setting('app.tenant_id', true), '')::uuid` in `USING` and `WITH CHECK`, wrapped in `(SELECT ...)`, plus FORCE and leading-`tenant_id` index | M1-TEN-01 | M1 |
| `withTenantTx`, no session state, driver import ban | M1-TEN-02 | M1 |
| Schema lint (policy shape, FORCE, security_invoker, no SECURITY DEFINER, composite FKs, role audit, partition privileges) | M1-TEN-03 | M1 |
| Isolation harness direct on PG 16 and 18 with route replay | M1-TEN-04 | M1 |
| Isolation suite through PgBouncer 1.26.1+ with `pool_size=1` negative control, failed-tx case, NULLIF case | M1-TEN-05 | M1 |
| Partition rule: grants on parents only, partitions created by `migrator`, direct-partition test expects 42501 | M1-TEN-06 | M1 |
| pg-boss rules: no LISTEN/NOTIFY behind the pooler, migrator owns schema, ids-only payloads, transactional enqueue | M1-PLAT-06 | M1 |
| Pre-tenant lookups in `identity` schema | M1-TEN-08 | M1 |
| Envelope encryption with tenant/purpose context | M1-PLAT-08 | M1 |
| Upload scanning, type allow-list, tenant-prefixed keys | M2-FILE-01..03, M2-SEC-02 | M2 |
| Harness extended per new table/route | M2-SEC-01, M5-API-06 | M2, M5 |
| Mobile token security (PKCE, rotation, reuse detection) | M3-AUTH-01 | M3 |
| Isolation suite re-run after every upgrade path | M4-REL-05 | Self-hosted (later) |
| Pre-user security review | M4-SHA-04 | M4 (Cloud beta) |
| API keys, SSRF-safe outbound, security_invoker report views | M5-API-01, M5-HOOK-02, M5-RPT-01 | M5 |
| Isolation on the real cloud stack | M6-SEC-01 | M4 (Cloud beta) |
| Operator console cannot read tenant data; switching organisation never crosses tenants | M4-TOPS-01, M4-TOPS-02 | M4 (Cloud beta) |
| Pen test, DAST/WAF | M6-SEC-02..03 | M6 |

### 9.3 CI gates

Gates are cumulative: once introduced they are required status checks on `main` forever. Each gate is a hard failure unless marked nightly.

| Gate | Introduced | Notes |
|---|---|---|
| Lint, typecheck, module-boundary lint, unit tests | M1-CI-01 | Turborepo cache; DB-driver import ban |
| Schema lint | M1-TEN-03 | Runs on a freshly migrated database |
| Isolation suite, direct, PostgreSQL 16 and 18 | M1-TEN-04, M1-CI-02 | Includes route replay |
| Isolation suite through PgBouncer with negative control and direct-partition test | M1-TEN-05/06 | Fails if the negative control stops detecting the leak |
| SAST, SCA, secret scan | M1-CI-03 | Allow-list entries expire |
| Image build, Trivy (fixable critical/high), SBOM | M1-CI-03/04 | Weekly rebuild for base-image patches |
| OpenAPI emission and generated-client diff | M1-PLAT-03 | Fails if the client is stale |
| Web static-export feature check and deep-link Playwright tests | M1-WEB-10 | Forbids `proxy.ts`, rewrites, redirects, headers, Server Actions |
| Compose e2e smoke (Playwright) | M1-WEB-11 | Traces on failure |
| Performance budgets (nightly): list < 500 ms, search < 200 ms, tag lookup/scan < 150 ms, check-out < 300 ms, import throughput, dry run | M1-CI-05, M2-OPS-01 | p95 on 2 x 50k-asset tenants |
| Mobile typecheck/tests and duplicate-React check | M3-MOB-01 | Only on mobile-path changes |
| Licence state-machine tests | M4-LIC-02 (Self-hosted, later) | Valid, 90%, expiring, grace, read-only, tampered, unknown `kid`, clock rollback |
| Fresh-install and N-2 upgrade tests, mobile TLS test | M4-REL-04/05/06 (Self-hosted, later) | On every semver tag (not every PR) |
| Migration classifier (expand/contract only) | M4-REL-03 (Cloud beta) | Contract steps only in a later release |
| UI-API parity and API conformance suite | M5-API-03/05 | 100% of UI actions have an operation |
| DAST (nightly) | M6-SEC-03 | Against staging |

### 9.4 Observability basics

- **M1:** JSON logs with `request_id`, `tenant_id`, `actor_id`; redaction tested; OpenTelemetry traces with `tenant_id` as an attribute (never a metric label); Prometheus `/metrics` (RED per route, DB pool, queue depth); `/healthz` and `/readyz`; optional Sentry (M1-OPS-01).
- **M4 Cloud beta:** full stack: dashboards, error tracking, alarms, on-call to the founder's phone, synthetic and uptime checks, runbooks, the timed restore drill (M6-MON-01..03).
- **M6:** SLOs (availability 99.9% proposal), public status page, per-tenant usage views (M6-TOPS-03), load test and capacity model (M6-MON-04).
- **Self-hosted (later):** operator-facing: stdout logs, `/metrics`, optional OTLP, support bundle (M4-BND-02).
- **Always:** every outbound call (webhook, SMTP, Snipe-IT, Stripe) logs request id, target host (not full URL with secrets) and outcome.

---

## 10. Sprint 0 checklist (the current work)

Goal: leave Sprint 0 with everything M1 needs to start without further decisions: a buildable empty repo, a reviewed data model and API contract draft, a design system and wireframes the founder has signed off, and this backlog agreed. Planning documents already exist: `docs/01_feature_matrix.md`, `docs/02_product_plan.md`, `docs/03_system_architecture.md`, `docs/04_validation_report.md`, `docs/validation/`.

Status legend: [x] done, [~] in progress, [ ] todo.

**Repo scaffold**
- [ ] **S0-REPO-01** (Claude, after F-01) `git init`, GitHub remote, pnpm workspaces + Turborepo with empty `apps/api`, `apps/web`, `apps/mobile` (placeholder), `packages/api-client`, `packages/schemas`, `packages/ui-tokens`; Node 24 pin; proprietary `LICENSE`, `.gitignore`, `.editorconfig`, `CODEOWNERS`, PR template containing the Definition of Done checklist; a hello-world CI workflow green on `main`.
- [ ] **S0-REPO-02** (Both) Founder machine verified: Docker Desktop running, Node 24, pnpm, Git Bash; `docker run hello-world` and a throwaway `postgres:18` container start.
- [ ] **S0-SPK-01** (Claude) Preserve the RLS/PgBouncer spike as reusable test fixtures: the spike's files (docker-compose, `pgbouncer.ini`, `init/01_schema.sql`, `rls_test.mjs`, `boss_test.mjs`) lived in a session scratchpad, so copy or recreate them under the repo (for example `spikes/rls_pgbouncer/`) before M1-TEN-04/05 reuse them.

**Data model and API contract draft**
- [ ] **S0-DATA-01** (Both) Data model draft for M1 and M2 entities: ERD, column lists, tenancy classification (tenant / non-tenant / partition), keys and composite FKs, state-type enum, person vs login-user shape, location path encoding options, loaner-pool options; proposed path `docs/06_data_model.md`. Resolves the status state-type inconsistency (question 3, section 12).
- [ ] **S0-API-01** (Claude) API contract draft: resource list for M1-M2, URL conventions, problem types, auth (cookie and bearer), pagination/filter/idempotency/ETag rules, permission catalogue, OpenAPI skeleton; proposed path `docs/07_api_contract.md` plus a draft OpenAPI file consumed later by M1-PLAT-03.
- [ ] **S0-ADR-01** (Both) Decision stubs with a recommendation each, ready for founder sign-off: data access layer (Kysely vs Drizzle), migration tool, boundary-lint tool, i18n library for static export, web detail-route strategy, breached-password provider, loaner-pool model, location path encoding, working product name.

**Design system and wireframes**
- [ ] **S0-DES-01** (Both) Design system v0 in `packages/ui-tokens`: colour (light/dark), type scale, spacing, radius, elevation, iconography, motion; component inventory with states; accessibility rules (WCAG 2.2 AA target); founder approves the visual direction.
- [ ] **S0-DES-02** (Both) Low-fidelity wireframes: M1 (login, MFA, nav shell, assets list with filters, asset detail/create, category + custom-field builder, settings, users) and M2 (location tree, check-out dialog, history timeline, import wizard, label sheet generator, loaner quick flow); founder sign-off.
- [ ] **S0-DES-03** (Both, can trail into M2) Mobile wireframes for M3 (home, scan, asset card, check-out, stocktake) so M3-MOB-05 starts with direction.

**Backlog and docs**
- [~] **S0-BKL-01** (Claude/Founder) This backlog (`docs/05_backlog.md`) written; founder reviews sizes, order and the open questions in section 12.
- [~] **S0-DOC-01** (Claude; another agent in progress) Update `docs/02_product_plan.md` and `docs/03_system_architecture.md` to the M1-M6 milestone language; add a doc map; keep a changelog line per change.
- [x] **S0-DOC-02** Validation reports and decisions 1-28 are in the plan.

**Founder actions that start now**
- [ ] F-01 GitHub org and branch protection; F-03 working name and domain; F-04 legal entity status check; F-05 D-U-N-S request (start of M1 at the latest).

**Sprint 0 exit:** S0-REPO-01, S0-SPK-01, S0-DATA-01, S0-API-01, S0-ADR-01, S0-DES-01, S0-DES-02 and S0-BKL-01 done; F-01 done. M1-REPO-01 can then start the same day.

---

## 11. Parked beyond M6 (not scheduled)

From the plan's confirmed cuts and later phases; not part of any milestone above. Listed so they are not silently lost. (The Self-hosted edition is not parked: it is postponed and built on demand, section 7a.)

- **v1.1 (after Cloud launch):** Intune + Entra ID sync and Google Admin ChromeOS device sync (connector SPI), Slack/Teams notifications, import undo (rollback; before-images already stored by M2-IMP-01), label template editor, self-hosted push relay (licence-gated), end-user acceptance/e-signature, passkeys, web installable PWA (Could), SAML slip-over if the team shrinks.
- **v2:** discovery agent and installed-software inventory, offline-first Expo app, Helm chart, air-gapped install, self-hosted SAML via Keycloak broker and SCIM, Vault/KMS key adapter, contracts, PM schedules, work orders (light), rules/approvals, no-code report builder, multi-company UI, custom roles.
- **v3+:** agentless/cloud/SaaS discovery, AI features, EU cell, ITSM connectors.

---

## 12. Open questions and ambiguities found in the plan (for founder decision)

1. **Closed beta vs milestones.** The plan runs a Cloud closed beta at about month 5 with 5-10 design partners; the new milestones put the first real users on the Self-hosted bundle (M4) and the Cloud launch at M6. Assumption used here: design partners run the Self-hosted bundle on their own host (or a founder-run Compose instance per partner) between M4 and M6, and the decision-20 keep/kill metrics are collected from those installs. Confirm, because "Cloud beta" and "Self-hosted beta" produce different support loads. **Resolved 2026-12-02 (plan decision 29, Cloud first): the design partners use the Cloud beta (M4); the Self-hosted edition is built only on demand.**
2. **Security assurance before M4.** M4 puts real customer data on installs before the external pen test (M6). This backlog adds an internal review (M4-SHA-04). Decide whether to pay for an interim external review of tenant isolation before partners install (F-29). (Since 2026-12-02 the real data sits on our Cloud beta, M4, before the M6 pen test; the question stands.)
3. **State types.** Plan 5.3 lists "ready, assigned, in repair, archived/disposed, lost"; plan 7.1 lists "deployable, deployed, pending, archived, lost". M1-REG-03 uses ready, assigned, pending, in_repair, archived, lost; confirm in S0-DATA-01. **Resolved 2026-11-17 — see docs/engineering/decisions.md.**
4. **"MFA-ready" in M1.** Interpreted as TOTP fully implemented with per-tenant enforcement; passkeys deferred. Confirm.
5. **OIDC social login (a plan Must)** is not named in any milestone. Placed in M4 (Self-hosted needs it); Cloud reuses it in M6. If Cloud design partners need Google/Microsoft login earlier, move M4-SHA-01 into M2. (Re-planned 2026-12-02: M4-SHA-01 sits in M6 Cloud launch; pull it into the Cloud beta if a partner needs it.)
6. **Stocktake (a plan Must)** is not named in M2 or M3. Placed in M3 because mobile scanning is its main use, with web screens alongside. **Resolved 2026-11-17 — see docs/engineering/decisions.md.**
7. **Items not named in any milestone** and where they were placed: attachments/ClamAV and notifications (M2, needed by repair log, check-in photos and loaner alerts), vendors (M1, referenced by assets), saved views and list export (M2), command palette (M1), location scoping (M2, Should), straight-line depreciation (M5, Should), full tenant export (M4, because Self-hosted guarantees export in read-only mode; kept in the M4 Cloud beta since 2026-12-02 for portability and DPDP requests), audit log write path (M1) vs UI (M5).
8. **Idempotency-Key and ETag** are pulled forward into M1-PLAT-02 although "REST API completeness" is M5, because M2 check-out and the M3 retry queue need them. M5 completes parity, API keys, rate limits and docs.
9. **Signup and onboarding wizard.** Plan lists tenant signup under the MVP; milestones place self-serve signup at M6 (Cloud) and a bootstrap CLI/first-run at M1/M4. Confirm that M1-M5 need no self-serve signup. **Resolved 2026-12-02 (plan decision 29):** the Cloud beta (M4) onboards invited organisations through the operator console and first-run onboarding (M4-TOPS-01, M4-TOPS-03); public self-serve sign-up stays in M6 (M6-TOPS-01).
10. **SCIM in M6.** The milestone says "SAML/SCIM add-on", but the plan makes SCIM a v2 item; M6-SSO-02 is therefore marked (Could).
11. **Unlisted breached-password check.** Online breach lists conflict with offline Self-hosted installs; M1-AUTH-02 uses a bundled local list plus an optional online provider.
12. **N-2 upgrade test is vacuous early.** With no prior releases there is nothing to upgrade from; M4-REL-05 cuts early pre-release tags to make the test meaningful.
13. **QR links and mobile deep links.** Labels encode `<PUBLIC_URL>/s/<code>`; one store app serves many self-hosted domains, so iOS universal links/Android app links cannot be pre-associated with every customer domain. Assumption: the phone camera opens the web landing page, and in-app scanning uses `expo-camera`. Confirm that is acceptable.
14. **EAS Production plan timing.** The plan implies it is needed for OTA code signing from M3; if OTA is unused until launch, paying from M6 saves cost (F-08). Founder decision.
15. **Spike artifacts.** The RLS/PgBouncer spike files were created in a session scratchpad, not the repo (S0-SPK-01).
16. **Product name.** Documents use "Asset Tracker" as a placeholder; the name affects the domain (F-03), registry naming (M4-REL-02), store listings and licence customer records.
17. **Calendar mapping.** The plan's month markers assume 5-6 engineers; this backlog has no dates. Re-baseline after M1 using actual velocity (sizes S/M/L converted at 0.5/1.5/4 working days) and compare with the plan's GA target.
18. **Data access layer and migration tool** remain open in architecture 8.5; M1-DB-01 decides them.

---

## 13. Re-baselining

After M1-UX-01, record actual days spent per size class and recompute remaining effort; publish the result as a changelog entry at the top of this document. Scope changes between milestones are made by editing this file (add stories with new IDs, mark dropped ones `DROPPED`), never by silently reusing IDs.
