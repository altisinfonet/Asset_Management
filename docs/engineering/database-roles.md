# Database roles runbook

Every process of Axemtra connects to PostgreSQL as one of a few **login roles**, each allowed exactly what its
job needs and nothing more. The roles are created by `docker/postgres/init/01-roles.sql` (run as the database
superuser; the migrations cannot create roles), and their grants are written by the migrations. The role audit
(`schema:lint`, also run by every `migrate`) fails when a role holds more, or less, than its set.

## 1. The roles

| Role           | Who connects                         | Pool and variable                                        | May do                                                                                                                                                                                                 | Decision |
| -------------- | ------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `app_owner`    | `migrate`; the scheduler's owner jobs; the CLI's operator commands | `MIGRATOR_DATABASE_URL` / `MAINTENANCE_DATABASE_URL`, **direct** to Postgres (never PgBouncer) | Owns every object: migrations, partition creation, pg-boss maintenance. Not superuser, no BYPASSRLS: FORCE RLS binds it too. | ADR 0001 |
| `app_user`     | api, worker, scheduler: every tenant query | `DATABASE_URL`, through PgBouncer                        | The tenant tables under row-level security (its grants are per table, written by the migrations). In schema `identity` only **SELECT and INSERT on `tenant_directory`**: it cannot read or write a password, session, token or MFA row of any organisation. | ED-05, ED-61 |
| `app_identity` | api; since 0.8.8 the scheduler (its billing jobs) | `IDENTITY_DATABASE_URL` (required on both), through PgBouncer | The `identity` tables of authentication: email lookups, passwords, MFA factors and codes, browser sessions, phone codes and tokens, reset and invitation tokens, API-key lookups, sign-in throttling, the security log (append only, never read), the directory's status. Since 0.6.6 (ED-82) the support grants' and support sessions' lookups (`support_grant_lookup` SELECT, INSERT, UPDATE; `support_session_lookup` SELECT, UPDATE). **Nothing in schema `app`** (it cannot even name a tenant table). Since 0.6.8 (ED-83): INSERT only on `support_request_lookup` (the copy of each Contact support message, migration 0700). Since 0.7.0 (ED-85, migrations 0780, 0790): SELECT on `payment_provider` and `payment_route` (to route and decrypt; never writes them); SELECT, INSERT, UPDATE on `plan_subscription`, `payment_mandate`, `billing_payment`, `payment_event`, `billing_profile`, `invoice_series` and `billing_invoice` (checkout, confirmation, webhooks, the hourly renewal job on the scheduler, the billing details). Since 0.8.14 (AUDIT B.159, migration 1121): SELECT, INSERT, UPDATE on `price_notice` (each subscription's notice of a price increase). Since 0.8.2 (AUDIT B.111, migration 0850): SELECT of the columns `id` and `status` only of `operator_account` (a support session is accepted only while the operator who started it is active; never a password hash, TOTP secret, email or name). | ED-61 |
| `app_operator` | api (the operator console); every process for the console's Settings (ED-101) and the usage counts (ED-96); the scheduler's daily contract job and the CLI's `plans:contract-check` (ED-77) | `OPERATOR_DATABASE_URL`, through PgBouncer               | The operator tables and SELECT on the directory; the plan rows, approvals of a second Free organisation (grant kept, unused since 0.6.7), the sign-up requests and funnel (read) (0510, 0520, 0540). Since 0.6.6 (ED-82, 0620) SELECT on `support_grant_lookup` and SELECT, INSERT, UPDATE on `support_session_lookup` (start and end support sessions; never a grant). Nothing in schema `app`. Since 0.6.8 (ED-83): SELECT on `support_request_lookup` (the Support requests page; never the tenant table). Since 0.7.0 (ED-85): SELECT, INSERT, UPDATE on `payment_provider` (keys as ciphertext), SELECT, INSERT, UPDATE, DELETE on `payment_route`, SELECT on `plan_subscription`, `payment_mandate`, `billing_payment` (which provider an organisation uses, the counts that refuse a removal) and UPDATE of the manual refund's three columns of `plan_subscription`. Since 0.8.0 (ED-86, migration 0815): SELECT of the columns `tenant_id` and `country` only of `billing_profile` (the paying country column and filter; nothing else of the billing details). | ED-58 |
| `app_retention` | the scheduler (daily partition job; since 0.6.5 the hourly `account.deletion-erase` job of "Delete my account", ED-80); the CLI's `tenant:purge`, `person:erase`, `retention:run`; since 0.8.5 `demo:review-tenant` and the nightly `app_review.reset` of the App Review demo organisation (ED-95), which may reset only that marked organisation; `demo:sales-tenant` and the scheduler's `sales_demo.reset` of the sales demo organisation (ED-110), which may reset only the organisation marked `sales_demo` | `RETENTION_DATABASE_URL`, through PgBouncer (scheduler only) | SELECT and DELETE on every tenant table (never INSERT, never UPDATE of the audit log or the asset history), the personal columns of a person and a login (anonymisation), an organisation's sign-in rows (since 0.6.6 its support grant and session lookups too, ED-82), its directory and overview rows, INSERT on the operator audit. It **owns the monthly partitions** of `audit_log` and `asset_history`, so it alone drops them. `app_owner` is a member of it (to hand each new partition over); `app_user` never is. Since 0.6.8: SELECT, DELETE on `identity.support_request_lookup` (with the organisation, and a person's copies at their erasure). Since 0.6.9 (migration 0720, founder 2026-12-11): UPDATE of `message` and `user_agent` only on `app.support_request` (an erased person's Contact support messages read "[Message erased]", without the user agent). Since 0.7.0 (ED-85): SELECT, DELETE on the organisation's `plan_subscription`, `payment_mandate`, `billing_payment`, `payment_event` and `billing_profile` (since 0.8.14 `price_notice` too, migration 1121). Since 0.8.14 (ED-112, migration 1140): the purge keeps the subscriptions, payments, refunds and event ids, so UPDATE of the payer's columns and the charge state of `plan_subscription` and of `status`, `failure_reason`, `updated_at` of `billing_payment`; SELECT, DELETE on `billing_invoice` (the billing retention deletes invoices and credit notes after 8 financial years); never on `invoice_series`. | ED-62 |

The exact grants of `app_identity` and of `app_user` in schema `identity` are in [decisions.md](decisions.md) ED-61
(table) and in `apps/api/src/db/maintenance.ts` (`IDENTITY_ROLE_PRIVILEGES`, `RUNTIME_IDENTITY_PRIVILEGES`), which the
role audit checks both ways; those of `app_retention` in ED-62 and in `auditRetentionRole` (computed from the catalogue:
a tenant table created without the retention grant fails `schema:lint`; `app.apply_tenant_conventions` gives it).

**The console's Settings (released in 0.8.8, ED-101, migration 1000).** `identity.service_setting` (three rows: the
settings, the SMTP password and the client secrets as ciphertext): `app_operator` SELECT, UPDATE; `app_user` SELECT of
`section`, `active`, `version` only (to notice that settings exist, never what they are). `identity.service_image` (the
logos and icons, append-only): `app_operator` SELECT, INSERT. `app_identity` and `app_retention`: nothing on either. The
api, the worker and the scheduler each read them over one connection of their own as `app_operator`; no role that serves
customers' requests can read a secret.

**The Storage tab (released in 0.8.9; ED-102, migration 1020).** A fourth row of `identity.service_setting`: the storage
account, its secret key as ciphertext, and the results of the last test (`draft_test_steps`). No new grant: `app_operator`
reads and changes it, `app_user` sees only that a storage is switched on. The commands of section 4 that touch files need
`OPERATOR_DATABASE_URL` and the master key next to `RETENTION_DATABASE_URL`.

**Cancelled organisations (0.8.5, ED-94, migration 0890).** `identity.tenant_lifecycle` (one row per organisation that
was cancelled or put on legal hold): `app_operator` SELECT, INSERT, UPDATE (Cancel organisation, Undo cancel, Legal
hold); `app_retention` SELECT, DELETE and UPDATE of `purge_after`, `purge_notice_at`, `updated_at` only (the scheduler's
daily `tenant.lifecycle` job records the last notice and purges; it can never lift a hold or change a cancellation);
`app_user` SELECT of `tenant_id`, `legal_hold`. `identity.tenant_tombstone` (what remains of a purged organisation:
hashes of its slug and name, dates, counts, no personal data): `app_retention` SELECT, INSERT only; nobody updates or
deletes one. `tenant:purge` refuses an organisation on legal hold and writes the tombstone too.

**Why `app_user` reads every organisation's directory row and plan columns** (reviewed again by the security review of
2026-12-16, AUDIT B.111; no change). The two `identity` tables are read by the runtime role **before any tenant context
exists** or **across organisations by design**, so neither a narrower grant nor a security-invoker view limited to
`app.tenant_id` would work:

- `identity.tenant_directory` SELECT: `ControlPlaneService.resolveTenant` / `findBySlug` / `assertTenantActive` run in a
  pre-tenant transaction (`withPreTenantTx`: the organisation of a request, a sign-in slug or a job is not known or not
  yet trusted); the scheduler and the outbox relay of the worker fan out over every active organisation
  (`listActiveTenants`); the CLI and the seed find an organisation by slug. The table holds ids, slugs, status, cell
  and dates only, never a name, a person or a credential.
- `identity.tenant_directory` INSERT: `app.provision_tenant` (security invoker; `SECURITY DEFINER` is banned by
  `schema:lint`) creates the row in the same transaction as the organisation's first tenant rows (`bootstrap-tenant.ts`).
  UPDATE and DELETE stay refused (`test/isolation/identity-role.e2e.test.ts`).
- `identity.tenant_plan`, SELECT of the plan columns only: the entitlement source (`DbEntitlementSource.entitlementsFor`)
  reads an organisation's row by id outside a tenant transaction (the rate limit before the request's tenant transaction,
  the daily plan-limits check of the scheduler) and caches it; the note, the sign-up email and the provider reference are
  not granted. The plan columns of another organisation reveal its plan and limits, not its data.
- `identity.tenant_lifecycle`, SELECT of `tenant_id` and `legal_hold` only (0.8.5, ED-94): the storage clean-up skips
  an organisation on legal hold. The cancellation dates, reason and the hold's reason are not granted.

A SQL injection in a tenant query would therefore learn the list of organisations, their status and their plans; this
is accepted (Info) and recorded in [security-review-2026-12.md](security-review-2026-12.md) section 6b.

Each role that goes through PgBouncer has its own line in `docker/pgbouncer/userlist.txt` and therefore its own pool
(16 server connections per database and user). Transaction pooling needs nothing else: no role uses session state.

## 2. Upgrade a running stack (local Docker)

```bash
docker compose up -d --build
```

That is all. On every `up` Compose:

1. re-applies `01-roles.sql` as the superuser (one-shot `postgres-roles`): a database created before a role existed
   gets it, with the dev password;
2. tells PgBouncer to re-read its config and user list (one-shot `pgbouncer-reload`): a new role is accepted without
   restarting PgBouncer;
3. runs the migrations (`migrate` waits for step 1); a migration that needs a new role refuses to run without it;
4. starts the api with its variables (the api waits for steps 2 and 3).

Check (optional):

```bash
docker compose ps -a                         # postgres-roles, pgbouncer-reload, migrate: exited (0)
docker compose run --rm --entrypoint node migrate dist/cli/main.js schema:lint
#   schema lint OK (0 violations); role audit OK
docker exec assettracker-postgres-1 psql -U app_user -d app -c "select count(*) from identity.credential"
#   ERROR:  permission denied for table credential
```

## 3. Other installations (managed Postgres, CI)

1. As the master / superuser, with real passwords (never the dev ones):
   `psql -h <host> -U <superuser> -d app -v ON_ERROR_STOP=1 -v app_owner_password=... -v app_user_password=... -v app_operator_password=... -v app_identity_password=... -v app_retention_password=... -f docker/postgres/init/01-roles.sql`
2. Add each pooled role to PgBouncer's user list (`"app_identity" "<scram secret or password>"`) and reload it.
3. Migrate (`MIGRATOR_DATABASE_URL`, direct).
4. Set on the **api**: `DATABASE_URL` (app_user), `IDENTITY_DATABASE_URL` (app_identity), `OPERATOR_DATABASE_URL`
   (app_operator). Worker and scheduler get `DATABASE_URL` and `OPERATOR_DATABASE_URL` (the console's Settings, ED-101); the scheduler also `IDENTITY_DATABASE_URL` (its billing jobs, since 0.8.8), `MAINTENANCE_DATABASE_URL` (owner),
   `RETENTION_DATABASE_URL` (app_retention) (its daily contract job of the plans, ED-77, uses `OPERATOR_DATABASE_URL` too).
   Never the sign-in variable on the worker, never the retention variable outside the scheduler.
   Since 0.6.1 (migration 0510) `app_user` also reads the plan columns of `identity.tenant_plan` (column grants: never the
   note, the sign-up email or the provider reference) and `app_identity` reads and writes the plan rows, the sign-up
   requests and approvals (approvals unused since 0.6.7, ED-78 amendment of 2026-12-11; the grants stay until the table is
   dropped) and appends to the funnel (0520); the role audit checks the exact sets.

CI does steps 1-3 with the dev passwords and passes `IDENTITY_DATABASE_URL` and `RETENTION_DATABASE_URL` to both e2e
runs (direct and through PgBouncer).

## 4. Retention: expired months, offboarding, erasing a person (ED-62)

Everything that removes data runs as `app_retention` and is recorded in the operator audit (the console's **Audit log**
lists it). On the local stack the commands run in the scheduler's container, which has the variable and the storage
settings:

```bash
docker compose run --rm --entrypoint node scheduler dist/cli/main.js <command> ...
```

| Command | What it does |
| ------- | ------------ |
| `retention:run` | Drops the months of `audit_log` older than `AUDIT_LOG_RETENTION_MONTHS` (default **36**) and of `asset_history` older than `ASSET_HISTORY_RETENTION_MONTHS` (default **84**), whole months, UTC; minimum 12 each. The scheduler runs the same step every day after creating the coming months (job `maintenance.partition-rotate`); this command does it now. Prints what it dropped (usually nothing). Since 0.8.5 (ED-93) it also deletes, in batches each recorded in the operator audit (`operator.retention.records_purged`), ended sessions after `RETENTION_SESSION_DAYS` (90), `security_event` after `RETENTION_SECURITY_EVENT_MONTHS` (12), the operator audit after `RETENTION_OPERATOR_AUDIT_MONTHS` (24; purge, erasure and billing records kept), notifications after `RETENTION_NOTIFICATION_MONTHS` (12), Contact support messages after `RETENTION_SUPPORT_REQUEST_MONTHS` (24) and ended sign-ups after `RETENTION_SIGNUP_DAYS` (30), and prints the counts. Idempotent. |
| `tenant:purge --slug <slug> --confirm <slug>` | **Offboarding, cannot be undone.** Only a **suspended** organisation (suspend it in the operator console first; an active one is refused). Deletes its stored files, then every row of every tenant table, its sign-ins, its overview and directory rows in one transaction; the slug becomes free. Prints the rows deleted per table. A purge that failed half-way leaves the organisation `pending_deletion` (nobody can use it) and can simply be run again. |
| `person:erase --slug <slug> --person <id or email> --confirm <the same>` | **Erasure on request (DPDP / DSAR).** Deletes the person's sign-ins (password, two-step, sessions, phone sign-ins, links), notifications, saved views, role assignments, API keys, invitations and their own photos, and every full data export archive of the organisation (they contain the person; refused while an export is running); renames the person and the login to "Erased person" and empties every personal field (the login's address becomes `erased-<id>@erased.invalid`, disabled and archived). Custody, history, stocktakes, repairs and the audit log stay and show "Erased person". Since 0.6.9 the login's Contact support messages keep their row (reference, category, app version, time) but their text becomes "[Message erased]" and their user agent is emptied (ED-83 amendment; the operator console's copies are deleted). The organisation's only active administrator is refused (make someone else administrator first). Since 0.6.5 the same erasure runs by itself 7 days after a person (or an Administrator) deleted an account ("Delete my account", ED-80): the scheduler's hourly `account.deletion-erase` job reads `identity.account_deletion` and deletes the login's rows there in the erasure's transaction. Since 0.8.5 an Administrator can ask for the erasure of a person **without a login** in the web app (`POST /v1/people/{id}/erase` writes `app.person_erasure`; the api never holds this role): the scheduler's `person.erasure-requested` job (and the hourly run) erases them the same way, with `via: administrator` in the operator audit. The erasure also clears the organisation's sign-up email (`tenant_plan.signup_email`), the console's owner address and the sign-ups and organisation-less security events of the address (migration 0880 grants exactly those columns). |

What is deleted and what is kept, and why: [decisions.md](decisions.md) ED-62.

## 5. Troubleshooting

| Symptom                                                                    | Cause and fix                                                                                                                                                       |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate` fails: "role app_retention does not exist" or "app_owner is not a member of app_retention" | As for app_identity: `01-roles.sql` creates the role and the membership. |
| `migrate` fails: "role app_identity does not exist"                        | `01-roles.sql` was not run since the role was added. Compose: `docker compose up -d` (runs `postgres-roles` first). Elsewhere: section 3, step 1.                    |
| The api or the scheduler does not start: "IDENTITY_DATABASE_URL: required when APP_ROLE=api or scheduler" | Set the variable on both (Compose sets it).                                                                                                                      |
| `/readyz` answers 503 with `identity_db: error`; sign-in fails with "Something went wrong" and the api log says `SASL authentication failed` for `app_identity` | PgBouncer does not know the role yet: `docker compose up -d` (runs `pgbouncer-reload`) or `docker compose restart pgbouncer`; elsewhere add it to the user list and reload. |
| `schema:lint` reports `app_user has SELECT on identity.credential` (or `app_identity has … on app.…`, or `… lacks …`) | A grant was changed by hand. Remove the extra grant or restore the missing one; the migrations are the only place grants are written.                              |
| `schema:lint` reports `app_retention lacks SELECT on app.<new table>` | A tenant table was created without `app.apply_tenant_conventions` / `app.create_tenant_table`; grant `select, delete` to `app_retention` in the migration. |
| The scheduler logs "partition retention skipped: no RETENTION_DATABASE_URL" | Set the variable on the scheduler (Compose does). |
| `permission denied for table …` from code under `src/auth`                  | Code reached an identity table through the tenant pool (`TenancyService`) instead of `IdentityDb`, or a tenant table through `IdentityDb`. Every identity access goes through `IdentityDb.tx()`. |
