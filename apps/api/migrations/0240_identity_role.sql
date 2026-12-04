-- 0240_identity_role [M4-DB-01; ED-61, closing ED-05]: the sign-in tables move to their own narrow role.
--
-- Until now the runtime role `app_user` (api, worker, scheduler, every tenant query) also read and wrote the
-- `identity` tables of authentication through the same pool (ED-05, accepted for M1). A SQL-injection flaw in any
-- tenant query could then read a password hash or forge a session, a phone token, an API-key lookup or a reset
-- link of ANY tenant. From this migration:
--   - `app_identity` (created by docker/postgres/init/01-roles.sql; the migrator cannot create roles) has its own
--     pool through PgBouncer (`IDENTITY_DATABASE_URL`, api role only) and is granted below exactly what the sign-in
--     code uses: nothing in schema `app` (not even USAGE), no operator table;
--   - `app_user` keeps on schema `identity` only SELECT and INSERT on `tenant_directory`: SELECT because every role
--     resolves an organisation's status before serving it (api guard, worker skip, scheduler fan-out), INSERT
--     because `app.provision_tenant` creates the directory row in the same transaction as the tenant (an INSERT
--     cannot change an existing organisation: the tenant id and the slug are unique). Everything else is revoked.
-- The role audit (src/db/maintenance.ts auditRoles, run by `migrate` and `schema:lint`) checks both exact sets.
--
-- Foreign keys from `identity` into `app.user_account` / `app.invitation` / `app.api_key` keep working for
-- `app_identity` without any grant on `app`: PostgreSQL runs the referential checks and the ON DELETE actions as
-- the owner of the referenced table. Migration range 0240-0249 belongs to the database roles (M4-DB-01/02).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_identity') then
    raise exception 'role app_identity does not exist: run docker/postgres/init/01-roles.sql as the superuser first (docker compose does it in the postgres-roles service on every up; docs/engineering/database-roles.md)';
  end if;
end
$$;

grant usage on schema identity to app_identity;

-- The sign-in role: what authentication, sessions, phone tokens, MFA, throttling, password reset, invitations,
-- API-key lookups and Switch organisation read and write (ED-61 lists who uses what).
grant select                          on identity.tenant_directory     to app_identity;
grant update (status)                 on identity.tenant_directory     to app_identity;
grant select, insert, update, delete  on identity.login_identity       to app_identity;
grant select, insert, update          on identity.credential           to app_identity;
grant select, insert, update, delete  on identity.mfa_factor           to app_identity;
grant select, insert, update, delete  on identity.mfa_recovery_code    to app_identity;
grant select, insert, update          on identity.session              to app_identity;
grant select, insert, delete          on identity.api_key_lookup       to app_identity;
grant select, insert, delete          on identity.invitation_token     to app_identity;
grant select, insert, delete          on identity.external_identity    to app_identity;
-- Append-only and blind: the security log is written, never read, by the api.
grant insert                          on identity.security_event       to app_identity;
grant select, insert, update, delete  on identity.password_reset_token to app_identity;
grant select, insert, update, delete  on identity.mfa_challenge        to app_identity;
grant select, insert, update, delete  on identity.auth_throttle        to app_identity;
grant select, insert, update, delete  on identity.mobile_auth_code     to app_identity;
grant select, insert, update, delete  on identity.mobile_token         to app_identity;

-- The runtime role loses every identity table but the directory (and there only reading and the creation insert).
revoke all on identity.login_identity, identity.credential, identity.mfa_factor, identity.mfa_recovery_code,
              identity.session, identity.api_key_lookup, identity.invitation_token, identity.external_identity,
              identity.security_event, identity.password_reset_token, identity.mfa_challenge,
              identity.auth_throttle, identity.mobile_auth_code, identity.mobile_token
  from app_user;
revoke update, delete, truncate, references, trigger on identity.tenant_directory from app_user;
