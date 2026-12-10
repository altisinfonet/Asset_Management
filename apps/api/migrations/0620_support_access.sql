-- 0620_support_access [M6-TOPS-04; ED-82]: the support console. With an organisation's permission our staff look
-- into its web app to help: time-boxed, approved by the organisation, fully audited, no standing access.
--
-- An organisation's Administrator grants support access (Settings > Support access): a duration (1 hour, 24 hours or
-- 7 days), a level (`read_only`, or `allow_changes` as an explicit choice) and an optional note or ticket reference;
-- they revoke it at any time and it expires by itself. While a grant is active an operator (ED-58) starts a SUPPORT
-- SESSION from the operator console (the authenticator code again and a reason): a separate, short-lived principal
-- (at most `SUPPORT_SESSION_MINUTES`, 60, and never past the grant) in its own cookie, never the customer's login.
--
-- Two halves, as for every credential since ED-61:
--   - the TENANT half (schema app, FORCE RLS, the standard policy; what the organisation sees and what its audit log
--     names): `app.support_grant` (every grant, its end and why) and `app.support_session` (who from our side looked,
--     when, why, until when). Written by the api as the runtime role: the Administrator's own requests, and the system
--     for the steps an operator takes (ED-58: fixed operations, never queries shaped by operator input). The
--     scheduler's per-organisation `support.expiry` job records the expiry of grants and sessions (an audit entry
--     each), under the organisation's RLS context;
--   - the CONTROL-PLANE half (schema identity, named `*_lookup` like `api_key_lookup`; ids, levels and times only, the
--     Administrator's note, and the operator's name for the banner):
--     `identity.support_grant_lookup` (what the operator console and the authentication read) and `identity.support_session_lookup`
--     (the SHA-256 of the session cookie and its lifetime).
--
-- Who touches the control-plane tables (the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (the Administrator's grant and revoke, and the authentication of every support request, run on
--     the sign-in pool): support_grant SELECT, INSERT, UPDATE; support_session SELECT, UPDATE (last seen, ended);
--   - `app_operator` (the operator console starts and ends sessions; it reads only the active grants, never a note's
--     author): support_grant SELECT; support_session SELECT, INSERT, UPDATE;
--   - `app_retention`: SELECT, DELETE (deleted with the organisation);
--   - no tenant role (`app_user`) reads them: a SQL injection in a tenant query can neither read a support token's
--     hash nor forge a grant.
--
-- The audit log and the asset history learn a fifth kind of actor, `support` (the support session's id in
-- `actor_ref` / `actor_id`): a widened CHECK on both partitioned parents (every existing row still valid; the check is
-- validated once, which takes seconds at the size of the Cloud beta).
--
-- Expand-only (ED-64): new tables, grants, two widened checks. Migration range 0620-0639 belongs to the support
-- console.

select app.create_tenant_table(
  'support_grant',
  $body$
    level            text not null check (level in ('read_only', 'allow_changes')),
    duration         text not null check (duration in ('1h', '24h', '7d')),
    note             text check (note is null or length(note) <= 500),
    granted_by       uuid not null,
    granted_at       timestamptz not null default now(),
    expires_at       timestamptz not null,
    ended_at         timestamptz,
    end_reason       text check (end_reason is null or end_reason in ('revoked', 'replaced', 'expired')),
    ended_by         uuid,
    constraint support_grant_window check (expires_at > granted_at),
    constraint support_grant_end check ((ended_at is null) = (end_reason is null)),
    foreign key (tenant_id, granted_by) references app.user_account (tenant_id, id)
  $body$,
  'select, insert, update'
);
create index support_grant_open_idx on app.support_grant (tenant_id, expires_at) where ended_at is null;

select app.create_tenant_table(
  'support_session',
  $body$
    grant_id         uuid not null,
    operator_name    text not null check (length(operator_name) between 1 and 200),
    level            text not null check (level in ('read_only', 'allow_changes')),
    reason           text not null check (length(btrim(reason)) between 1 and 500),
    started_at       timestamptz not null default now(),
    expires_at       timestamptz not null,
    ended_at         timestamptz,
    end_reason       text check (end_reason is null
                                 or end_reason in ('ended', 'grant_revoked', 'grant_replaced', 'expired', 'operator_signed_out')),
    constraint support_session_window check (expires_at > started_at),
    constraint support_session_end check ((ended_at is null) = (end_reason is null)),
    foreign key (tenant_id, grant_id) references app.support_grant (tenant_id, id)
  $body$,
  'select, insert, update'
);
create index support_session_grant_idx on app.support_session (tenant_id, grant_id);
create index support_session_open_idx on app.support_session (tenant_id, expires_at) where ended_at is null;

create table identity.support_grant_lookup (
  id           uuid primary key,
  tenant_id    uuid not null references identity.tenant_directory (tenant_id),
  level        text not null check (level in ('read_only', 'allow_changes')),
  note         text check (note is null or length(note) <= 500),
  granted_by   uuid not null,
  granted_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  check (expires_at > granted_at)
);
create index support_grant_lookup_tenant_idx on identity.support_grant_lookup (tenant_id, expires_at desc);
create index support_grant_lookup_active_idx on identity.support_grant_lookup (expires_at) where revoked_at is null;
comment on table identity.support_grant_lookup is
  'non-tenant: the control-plane copy of an organisation''s support access grant (level and lifetime; the note is the Administrator''s ticket reference) that the operator console and the authentication of support sessions read (ED-82)';

create table identity.support_session_lookup (
  id              uuid primary key,
  tenant_id       uuid not null references identity.tenant_directory (tenant_id),
  grant_id        uuid not null references identity.support_grant_lookup (id),
  operator_id     uuid not null references identity.operator_account (id),
  operator_name   text not null check (length(operator_name) between 1 and 200),
  operator_email  text not null check (length(operator_email) between 3 and 320),
  level           text not null check (level in ('read_only', 'allow_changes')),
  reason          text not null check (length(btrim(reason)) between 1 and 500),
  token_hash      bytea not null unique,
  started_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  last_seen_at    timestamptz not null default now(),
  ended_at        timestamptz,
  end_reason      text check (end_reason is null
                              or end_reason in ('ended', 'grant_revoked', 'grant_replaced', 'expired', 'operator_signed_out')),
  ip              inet,
  user_agent      text,
  check (expires_at > started_at),
  check ((ended_at is null) = (end_reason is null))
);
create index support_session_lookup_tenant_idx on identity.support_session_lookup (tenant_id, started_at desc);
create index support_session_lookup_grant_idx on identity.support_session_lookup (grant_id) where ended_at is null;
create index support_session_lookup_operator_idx on identity.support_session_lookup (operator_id) where ended_at is null;
comment on table identity.support_session_lookup is
  'non-tenant: an operator''s support session in one organisation (the SHA-256 of its cookie, its lifetime, the operator''s name for the banner); never a tenant login (ED-82)';

-- Grants: explicit, per table.
grant select, insert, update on identity.support_grant_lookup   to app_identity;
grant select, update         on identity.support_session_lookup to app_identity;
grant select                 on identity.support_grant_lookup   to app_operator;
grant select, insert, update on identity.support_session_lookup to app_operator;
grant select, delete         on identity.support_grant_lookup   to app_retention;
grant select, delete         on identity.support_session_lookup to app_retention;

-- A support session is a kind of actor of its own in the audit log and the asset history.
alter table app.audit_log drop constraint audit_log_actor_type_check,
  add constraint audit_log_actor_type_check
  check (actor_type in ('user', 'api_key', 'integration', 'system', 'support'));
alter table app.asset_history drop constraint asset_history_actor_type_check,
  add constraint asset_history_actor_type_check
  check (actor_type in ('user', 'api_key', 'integration', 'system', 'support'));
