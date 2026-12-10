-- 0580_account_deletion [M6-MOBL-02; ED-80]: "Delete my account" (App Store 5.1.1(v), Google Play's account deletion
-- policy, the DPDP Act's right to erasure).
--
-- A login (one person's account in ONE organisation) asks for its own deletion, or an Administrator deletes another
-- person's account. The login is disabled and signed out everywhere at once by the api; the person's personal data is
-- erased a few days later (`ACCOUNT_DELETION_GRACE_DAYS`, 7) by the scheduler as the retention role, through the same
-- person erasure as `cli person:erase` (ED-62). Until then the person can cancel with the link in the confirmation
-- mail (a deletion they asked for), or an Administrator can (a deletion an Administrator started).
--
--   - `identity.account_deletion`: one row per login and request. `status`: `awaiting_confirmation` (a login of the
--     same email in ANOTHER organisation, "all my logins": nothing changed there yet, the person confirms it from the
--     link in the mail), `scheduled` (the login is disabled; erased once `erase_after` passed), `cancelled`. The row
--     holds ids only (no name, no address) and the SHA-256 of the single-use link (confirm, then cancel). The rows of
--     one "all my logins" request share `group_id` (control plane only: no organisation learns about another);
--     `previous_status` is what a cancellation restores. The scheduler deletes the row in the erasure's own
--     transaction; `identity.operator_audit` keeps the record.
--
-- Who touches it (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (the api's self-service and administrator routes and the public confirm / cancel links run on the
--     sign-in pool): SELECT, INSERT, UPDATE, DELETE;
--   - `app_retention` (the scheduler's erasure job, the organisation purge): SELECT, DELETE;
--   - no tenant role (`app_user`) and not the operator console.
--
-- Non-tenant table (control plane): no RLS, classified with a reason. Expand-only (ED-64): a new table and grants.
-- Migration range 0580-0599 belongs to account deletion.

create table identity.account_deletion (
  id                   uuid primary key,
  tenant_id            uuid not null references identity.tenant_directory (tenant_id),
  user_id              uuid not null,
  group_id             uuid not null,
  status               text not null check (status in ('awaiting_confirmation','scheduled','cancelled')),
  requested_by         text not null check (requested_by in ('self','administrator')),
  requested_by_user_id uuid,
  previous_status      text check (previous_status is null or previous_status in ('active','disabled')),
  token_hash           bytea unique,
  token_expires_at     timestamptz,
  items_checked_out    integer not null default 0 check (items_checked_out >= 0),
  created_at           timestamptz not null default now(),
  confirmed_at         timestamptz,
  erase_after          timestamptz,
  cancelled_at         timestamptz,
  foreign key (tenant_id, user_id) references app.user_account (tenant_id, id),
  check (status <> 'scheduled' or (erase_after is not null and confirmed_at is not null)),
  check (status <> 'cancelled' or cancelled_at is not null),
  check ((token_hash is null) = (token_expires_at is null))
);
create unique index account_deletion_open_idx on identity.account_deletion (tenant_id, user_id)
  where status in ('awaiting_confirmation','scheduled');
create index account_deletion_due_idx on identity.account_deletion (erase_after) where status = 'scheduled';
comment on table identity.account_deletion is
  'non-tenant: a login''s deletion (asked by the person or an Administrator), waiting for its confirmation or for the erasure after the grace; ids and a link hash only (ED-80)';

-- Grants: explicit, per table.
grant select, insert, update, delete on identity.account_deletion to app_identity;
grant select, delete                 on identity.account_deletion to app_retention;
