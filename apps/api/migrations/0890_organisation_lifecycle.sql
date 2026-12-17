-- 0890_organisation_lifecycle [0.8.5, M6-TOPS-02; ED-94; AUDIT B.122]: cancel an organisation, keep its data for a
-- window, then purge it on a schedule, and remember that it existed.
--
--   identity.tenant_lifecycle   one row per organisation that was ever cancelled or put under a legal hold, written by
--                               the operator console (`app_operator`):
--                                 - `cancelled_at`, `purge_after`, `cancelled_from` (the status before: Undo cancel
--                                   goes back to it), `cancel_reason`, `cancelled_by` (the operator account);
--                                 - `purge_notice_at`: when the Administrators were sent the last notice before the
--                                   purge (the scheduler, as `app_retention`);
--                                 - `legal_hold` (+ reason, when, by whom): an operator's hold; while it is on the
--                                   organisation is never purged (neither by the scheduler nor by `tenant:purge`) and
--                                   none of its files is removed by the storage clean-up (M6-TOPS-05).
--                               A cancelled organisation is `suspended` in the directory (every request and job refused
--                               with `403 tenant-inactive`, data kept, exactly as a suspension); this row says it is
--                               cancelled and when it goes.
--   identity.tenant_tombstone   one row per purged organisation, never deleted: the organisation id, SHA-256 hashes of
--                               its slug and name (lower-cased, trimmed), its plan, and the dates (created, cancelled,
--                               purge due, purged) with the counts of rows and files removed. No personal data: no
--                               name, email, address or free text in clear (ED-94). With the operator audit it answers
--                               "did organisation X exist and when was it deleted" for a lawyer or an auditor.
--
-- Who touches them (the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_operator`: SELECT, INSERT, UPDATE of the lifecycle row (Cancel organisation, Undo cancel, Legal hold);
--   - `app_retention`: SELECT, DELETE of the lifecycle row (it goes with the organisation), UPDATE of `purge_after`
--     (moved back when the last notice went out late),
--     `purge_notice_at` and `updated_at` only (also what its `select ... for update` claim needs); SELECT, INSERT of
--     the tombstone (append-only);
--   - `app_user` (the worker's storage clean-up): SELECT of `tenant_id` and `legal_hold` only;
--   - nobody else; no role may update or delete a tombstone.
--
-- Expand-only (ED-64): two new control-plane tables, an index and grants. Migration range 0890-0894.

create table identity.tenant_lifecycle (
  tenant_id          uuid primary key references identity.tenant_directory (tenant_id),
  cancelled_at       timestamptz,
  purge_after        timestamptz,
  cancelled_from     text check (cancelled_from in ('active', 'suspended')),
  cancel_reason      text check (cancel_reason is null or length(cancel_reason) between 1 and 500),
  cancelled_by       uuid,
  purge_notice_at    timestamptz,
  legal_hold         boolean not null default false,
  legal_hold_reason  text check (legal_hold_reason is null or length(legal_hold_reason) between 1 and 500),
  legal_hold_at      timestamptz,
  legal_hold_by      uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint tenant_lifecycle_cancel_check check (
    (cancelled_at is null) = (purge_after is null) and (cancelled_at is null) = (cancelled_from is null)
    and (purge_after is null or purge_after > cancelled_at)
  )
);
create index tenant_lifecycle_purge_idx on identity.tenant_lifecycle (purge_after) where cancelled_at is not null;
comment on table identity.tenant_lifecycle is
  'non-tenant: an organisation''s cancellation (when, why, by whom, when it is purged, the last notice) and an operator''s legal hold (M6-TOPS-02, ED-94); written by the operator console as app_operator';

create table identity.tenant_tombstone (
  tenant_id        uuid primary key,
  slug_sha256      text not null check (slug_sha256 ~ '^[0-9a-f]{64}$'),
  name_sha256      text check (name_sha256 is null or name_sha256 ~ '^[0-9a-f]{64}$'),
  plan_key         text check (plan_key is null or length(plan_key) between 1 and 40),
  created_at       timestamptz,
  cancelled_at     timestamptz,
  purge_after      timestamptz,
  purged_at        timestamptz not null,
  purged_by        text not null check (purged_by in ('scheduler', 'cli')),
  rows_deleted     integer not null default 0 check (rows_deleted >= 0),
  objects_deleted  integer not null default 0 check (objects_deleted >= 0)
);
comment on table identity.tenant_tombstone is
  'non-tenant: what is left of a purged organisation (its id, hashes of its slug and name, plan, dates, counts; no personal data), append-only (M6-TOPS-02, ED-94)';

-- Grants: explicit, per table.
grant select, insert, update on identity.tenant_lifecycle to app_operator;
grant select, delete on identity.tenant_lifecycle to app_retention;
grant update (purge_after, purge_notice_at, updated_at) on identity.tenant_lifecycle to app_retention;
grant select (tenant_id, legal_hold) on identity.tenant_lifecycle to app_user;
grant select, insert on identity.tenant_tombstone to app_retention;
