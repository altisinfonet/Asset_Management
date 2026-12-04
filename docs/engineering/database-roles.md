# Database roles runbook

Every process of Asset Tracker connects to PostgreSQL as one of a few **login roles**, each allowed exactly what its
job needs and nothing more. The roles are created by `docker/postgres/init/01-roles.sql` (run as the database
superuser; the migrations cannot create roles), and their grants are written by the migrations. The role audit
(`schema:lint`, also run by every `migrate`) fails when a role holds more, or less, than its set.

## 1. The roles

| Role           | Who connects                         | Pool and variable                                        | May do                                                                                                                                                                                                 | Decision |
| -------------- | ------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `app_owner`    | `migrate`; the scheduler's owner jobs; the CLI's operator commands | `MIGRATOR_DATABASE_URL` / `MAINTENANCE_DATABASE_URL`, **direct** to Postgres (never PgBouncer) | Owns every object: migrations, partition creation, pg-boss maintenance. Not superuser, no BYPASSRLS: FORCE RLS binds it too. | ADR 0001 |
| `app_user`     | api, worker, scheduler: every tenant query | `DATABASE_URL`, through PgBouncer                        | The tenant tables under row-level security (its grants are per table, written by the migrations). In schema `identity` only **SELECT and INSERT on `tenant_directory`**: it cannot read or write a password, session, token or MFA row of any organisation. | ED-05, ED-61 |
| `app_identity` | api only                             | `IDENTITY_DATABASE_URL` (required on the api), through PgBouncer | The `identity` tables of authentication: email lookups, passwords, MFA factors and codes, browser sessions, phone codes and tokens, reset and invitation tokens, API-key lookups, sign-in throttling, the security log (append only, never read), the directory's status. **Nothing in schema `app`** (it cannot even name a tenant table). | ED-61 |
| `app_operator` | api only (the operator console)      | `OPERATOR_DATABASE_URL`, through PgBouncer               | The operator tables and SELECT on the directory. Nothing in schema `app`.                                                                                                                              | ED-58 |

The exact grants of `app_identity` and of `app_user` in schema `identity` are in [decisions.md](decisions.md) ED-61
(table) and in `apps/api/src/db/maintenance.ts` (`IDENTITY_ROLE_PRIVILEGES`, `RUNTIME_IDENTITY_PRIVILEGES`), which the
role audit checks both ways.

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
   `psql -h <host> -U <superuser> -d app -v ON_ERROR_STOP=1 -v app_owner_password=... -v app_user_password=... -v app_operator_password=... -v app_identity_password=... -f docker/postgres/init/01-roles.sql`
2. Add each pooled role to PgBouncer's user list (`"app_identity" "<scram secret or password>"`) and reload it.
3. Migrate (`MIGRATOR_DATABASE_URL`, direct).
4. Set on the **api only**: `DATABASE_URL` (app_user), `IDENTITY_DATABASE_URL` (app_identity), `OPERATOR_DATABASE_URL`
   (app_operator). Worker and scheduler get `DATABASE_URL` (and the scheduler `MAINTENANCE_DATABASE_URL`), never the
   sign-in or operator variables.

CI does steps 1-3 with the dev passwords and passes `IDENTITY_DATABASE_URL` to both e2e runs (direct and through
PgBouncer).

## 4. Troubleshooting

| Symptom                                                                    | Cause and fix                                                                                                                                                       |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate` fails: "role app_identity does not exist"                        | `01-roles.sql` was not run since the role was added. Compose: `docker compose up -d` (runs `postgres-roles` first). Elsewhere: section 3, step 1.                    |
| The api does not start: "IDENTITY_DATABASE_URL: required when APP_ROLE=api" | Set the variable on the api (Compose sets it).                                                                                                                      |
| `/readyz` answers 503 with `identity_db: error`; sign-in fails with "Something went wrong" and the api log says `SASL authentication failed` for `app_identity` | PgBouncer does not know the role yet: `docker compose up -d` (runs `pgbouncer-reload`) or `docker compose restart pgbouncer`; elsewhere add it to the user list and reload. |
| `schema:lint` reports `app_user has SELECT on identity.credential` (or `app_identity has … on app.…`, or `… lacks …`) | A grant was changed by hand. Remove the extra grant or restore the missing one; the migrations are the only place grants are written.                              |
| `permission denied for table …` from code under `src/auth`                  | Code reached an identity table through the tenant pool (`TenancyService`) instead of `IdentityDb`, or a tenant table through `IdentityDb`. Every identity access goes through `IdentityDb.tx()`. |
