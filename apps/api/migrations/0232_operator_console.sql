-- 0232_operator_console [M4-TOPS-01; ED-58]: the operator console of the Cloud beta. Our own staff (operators)
-- sign in separately from every tenant, list the organisations with aggregate counts only, create an
-- organisation and invite its first owner (bootstrapTenant), resend that invitation, suspend and reactivate.
--
-- The database is what keeps the console away from tenant data. The console has its OWN login role,
-- `app_operator` (created by docker/postgres/init/01-roles.sql, like app_owner and app_user; the migrator cannot
-- create roles), with its own connection pool through PgBouncer. This migration grants it exactly:
--   - the operator tables below (accounts: read and a few columns updated, never inserted: accounts are created by
--     the CLI as the owner; sessions; the append-only operator audit log; the organisation overview);
--   - SELECT on identity.tenant_directory (id, slug, status, created_at of every organisation).
-- Nothing in schema `app` (no USAGE on the schema at all), no other identity table. `app_user` gets NOTHING on the
-- operator tables, so a tenant request can never read an operator session or account. The role audit
-- (src/db/maintenance.ts auditRoles) fails when either rule is broken.
--
-- The organisation list shows counts (active assets, users) and the first owner's email and status. Those come
-- from tenant tables, which app_operator cannot read: the api computes them as the system (app_user, one tenant
-- transaction per organisation under RLS, `count(*)` only) and the console stores the result in
-- identity.tenant_overview, which is all the console reads. No SECURITY DEFINER function (banned by the schema
-- lint, and the owner is bound by FORCE RLS anyway).
--
-- All tables are `non-tenant` (control plane): no RLS, classified with a reason. Migration range 0232-0239 belongs
-- to the operator console.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_operator') then
    raise exception 'role app_operator does not exist: run docker/postgres/init/01-roles.sql as the superuser first (docker compose does it in the postgres-roles service; docs/engineering/operator-console.md)';
  end if;
end
$$;

grant usage on schema identity to app_operator;

-- Operators: our staff, never a tenant login. Created, reset and disabled ONLY by the CLI (owner role). MFA is
-- always on: the TOTP secret is set at creation (envelope-encrypted by the app, context bound to the operator id).
create table identity.operator_account (
  id                    uuid primary key,
  email                 text not null unique check (email = lower(email) and length(email) between 3 and 320),
  display_name          text not null check (length(display_name) between 1 and 200),
  password_hash         text not null,                       -- argon2id PHC string
  totp_secret_encrypted bytea not null,
  totp_last_used_step   bigint,                              -- replay protection: last accepted 30 s step
  status                text not null default 'active' check (status in ('active','disabled')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  last_login_at         timestamptz
);
comment on table identity.operator_account is
  'non-tenant: operator console accounts (our staff), separate from every tenant login; created by the CLI only (M4-TOPS-01, ED-58)';

-- Operator sessions: an opaque token in its own cookie (__Host-at_operator), only the SHA-256 stored; short idle and
-- absolute lifetimes. Never accepted by tenant routes (they read another cookie and another table).
create table identity.operator_session (
  id              uuid primary key,
  token_hash      bytea not null unique,
  operator_id     uuid not null references identity.operator_account (id),
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  idle_expires_at timestamptz not null,
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  ip              inet,
  user_agent      text,
  check (idle_expires_at <= expires_at)
);
create index operator_session_operator_idx on identity.operator_session (operator_id) where revoked_at is null;
create index operator_session_expiry_idx on identity.operator_session (expires_at);
comment on table identity.operator_session is
  'non-tenant: operator console sessions (token hash only); never a tenant session';

-- Every operator action and every sign-in attempt (operator, action, organisation, time, IP). Append-only for
-- app_operator (SELECT and INSERT only). tenant_id deliberately has no foreign key: the record outlives the
-- organisation. Failed sign-ins carry the email that was tried in `subject` (the sign-in throttle counts them).
create table identity.operator_audit (
  id          uuid primary key,
  at          timestamptz not null default now(),
  operator_id uuid references identity.operator_account (id),
  subject     text check (subject is null or length(subject) <= 320),
  action      text not null check (action ~ '^operator\.[a-z_.]+$'),
  outcome     text not null default 'succeeded' check (outcome in ('succeeded','failed')),
  tenant_id   uuid,
  ip          inet,
  user_agent  text,
  request_id  text,
  detail      jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object')
);
create index operator_audit_at_idx on identity.operator_audit (at desc, id desc);
create index operator_audit_tenant_idx on identity.operator_audit (tenant_id, at desc) where tenant_id is not null;
create index operator_audit_login_subject_idx on identity.operator_audit (subject, at desc) where action = 'operator.login' and outcome = 'failed';
create index operator_audit_login_ip_idx on identity.operator_audit (ip, at desc) where action = 'operator.login' and outcome = 'failed';
comment on table identity.operator_audit is
  'non-tenant: control-plane operator audit log (who did what to which organisation, from where); append-only';

-- What the console shows about an organisation besides the directory row: its name, aggregate counts and its
-- first owner (email and whether the invitation was accepted). Written by the api as the system after counting
-- under RLS; refreshed when older than a minute. Counts only: no asset, person, file or audit row is ever copied.
create table identity.tenant_overview (
  tenant_id     uuid primary key references identity.tenant_directory (tenant_id),
  name          text not null check (length(name) between 1 and 200),
  active_assets integer not null default 0 check (active_assets >= 0),
  users         integer not null default 0 check (users >= 0),
  owner_user_id uuid,
  owner_email   text check (owner_email is null or length(owner_email) <= 320),
  owner_status  text check (owner_status is null or owner_status in ('invited','active','disabled')),
  created_by    uuid references identity.operator_account (id),
  refreshed_at  timestamptz not null default now()
);
comment on table identity.tenant_overview is
  'non-tenant: operator console snapshot of an organisation (name, aggregate counts, first owner); counts only, refreshed by the system';

-- Grants: explicit, per table, app_operator only.
grant select                          on identity.tenant_directory to app_operator;
grant select                          on identity.operator_account to app_operator;
grant update (totp_last_used_step, last_login_at, updated_at) on identity.operator_account to app_operator;
grant select, insert, update          on identity.operator_session to app_operator;
grant select, insert                  on identity.operator_audit   to app_operator;
grant select, insert, update          on identity.tenant_overview  to app_operator;
