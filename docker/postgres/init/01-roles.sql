-- Bootstrap (superuser) for the application database. Runs once on first start of an empty data
-- directory (docker-entrypoint-initdb.d, against POSTGRES_DB), and in CI / BYO Postgres via:
--
--   psql -h <host> -U postgres -d <db> -v ON_ERROR_STOP=1 -f docker/postgres/init/01-roles.sql
--
-- Roles (names match docs/engineering/schema.sql and the schema lint; see ADR 0001):
--   app_owner  owns the database and every object, runs migrations over a DIRECT connection.
--              Plain role (not superuser, no BYPASSRLS): FORCE RLS binds it too.
--   app_user   runtime role (api / worker / scheduler, through PgBouncer): owns nothing, no DDL,
--              NOBYPASSRLS, no default privileges; every grant is explicit in a migration.
--   app_operator  the operator console's role (M4-TOPS-01, ED-58), its own pool through PgBouncer: owns
--              nothing, no DDL, NOBYPASSRLS, member of nothing; granted ONLY the control-plane tables
--              (operator accounts, sessions, audit, the organisation overview) by migration 0232. It has
--              no privilege on any tenant table, so the console cannot read tenant data even by mistake.
--   app_identity  the sign-in role (M4-DB-01, ED-61), its own pool through PgBouncer, api and scheduler: owns nothing,
--              no DDL, NOBYPASSRLS, member of nothing; granted ONLY the `identity` tables of authentication
--              (passwords, sessions, phone tokens, MFA, throttling, reset and invitation tokens) by migration 0240,
--              nothing in schema `app`. `app_user` loses those tables, so a flaw in a tenant query can neither read
--              nor forge a password hash or a session of any tenant.
--   app_retention the retention role (M4-DB-02, ED-62), its own pool through PgBouncer, scheduler and CLI only:
--              NOBYPASSRLS, member of nothing, no DDL but dropping what it owns; SELECT and DELETE on the tenant
--              tables (never INSERT), a few columns of person / user_account (DSAR anonymisation), the sign-in rows
--              of an organisation, and it OWNS the monthly partitions of audit_log / asset_history so that it alone
--              drops them past retention (migration 0241). app_owner is a member of it (below), so
--              app.ensure_partitions can hand each new partition over; app_user never is.
--
-- Passwords default to the DEV value `dev`. Override with psql variables, never commit real ones:
--   -v app_owner_password=... -v app_user_password=... -v app_operator_password=...
--   -v app_identity_password=... -v app_retention_password=...
-- Idempotent: safe to re-run (CI, BYO Postgres, and an existing dev volume that predates a role: compose runs
-- this file on every `up` through the one-shot `postgres-roles` service). Schemas `app` / `identity`
-- and the grants on
-- them are created by the migrations (they run as app_owner), not here.

\if :{?app_owner_password}
\else
  \set app_owner_password dev
\endif
\if :{?app_user_password}
\else
  \set app_user_password dev
\endif
\if :{?app_operator_password}
\else
  \set app_operator_password dev
\endif
\if :{?app_identity_password}
\else
  \set app_identity_password dev
\endif
\if :{?app_retention_password}
\else
  \set app_retention_password dev
\endif

select format('create role app_owner login password %L nosuperuser nobypassrls nocreatedb nocreaterole noreplication', :'app_owner_password')
 where not exists (select 1 from pg_roles where rolname = 'app_owner') \gexec
select format('create role app_user login password %L nosuperuser nobypassrls nocreatedb nocreaterole noreplication noinherit', :'app_user_password')
 where not exists (select 1 from pg_roles where rolname = 'app_user') \gexec

select format('create role app_operator login password %L nosuperuser nobypassrls nocreatedb nocreaterole noreplication noinherit', :'app_operator_password')
 where not exists (select 1 from pg_roles where rolname = 'app_operator') \gexec
select format('create role app_identity login password %L nosuperuser nobypassrls nocreatedb nocreaterole noreplication noinherit', :'app_identity_password')
 where not exists (select 1 from pg_roles where rolname = 'app_identity') \gexec
select format('create role app_retention login password %L nosuperuser nobypassrls nocreatedb nocreaterole noreplication noinherit', :'app_retention_password')
 where not exists (select 1 from pg_roles where rolname = 'app_retention') \gexec

select format('alter role app_owner password %L', :'app_owner_password') \gexec
select format('alter role app_user password %L', :'app_user_password') \gexec
select format('alter role app_operator password %L', :'app_operator_password') \gexec
select format('alter role app_identity password %L', :'app_identity_password') \gexec
select format('alter role app_retention password %L', :'app_retention_password') \gexec
-- The owner hands each new monthly partition of audit_log / asset_history to app_retention (0241): that needs
-- membership (SET, and INHERIT so the owner keeps managing them). Gives the owner nothing it did not have.
select 'grant app_retention to app_owner'
 where not pg_has_role('app_owner', 'app_retention', 'MEMBER') \gexec

-- The owner owns the database (so it can create schemas and trusted extensions); nobody else
-- connects by default.
select format('alter database %I owner to app_owner', current_database()) \gexec
select format('revoke all on database %I from public', current_database()) \gexec
select format('grant connect on database %I to app_user', current_database()) \gexec
select format('grant connect on database %I to app_operator', current_database()) \gexec
select format('grant connect on database %I to app_identity', current_database()) \gexec
select format('grant connect on database %I to app_retention', current_database()) \gexec

-- Extension objects (gin_trgm_ops, ...) live in `public`; keep it readable but not writable.
alter schema public owner to app_owner;
revoke all on schema public from public;
grant usage on schema public to app_user;

-- pg_trgm: fuzzy search on tag / serial / name. btree_gin: GIN indexes that lead with tenant_id.
create extension if not exists pg_trgm   schema public;
create extension if not exists btree_gin schema public;

-- Unqualified names resolve to the application schemas first (the migrations still qualify).
alter role app_owner set search_path = app, identity, public;
alter role app_user  set search_path = app, identity, public;
alter role app_operator set search_path = identity;
alter role app_identity set search_path = identity;
alter role app_retention set search_path = app, identity;

-- NOTE: no ALTER DEFAULT PRIVILEGES anywhere. Defaults would also cover new partitions, which
-- must never be granted to app_user (docs/03_system_architecture.md 5.3). Grants are explicit.
