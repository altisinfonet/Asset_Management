-- 0600_plan_limits [M6-TOPS-03, M6-BILL-03; ED-81]: per-plan limits on stored files, audit retention and background
-- jobs, and the sweep of paid but unfinished sign-ups.
--
-- The plan DEFINITIONS (Free 1 GB of files and 1 month of audit log, Starter 10 GB and 12 months, Pro 50 GB and 36
-- months, Enterprise by agreement; the import and export quotas) live in the code (src/control-plane/plans.ts), like
-- every other limit (ED-77). This migration adds what differs per organisation and what has to be counted:
--
-- 1. `identity.tenant_plan` gains the operator's overrides of the two quotas that are agreed per contract
--    (Enterprise "by agreement"): `storage_limit_bytes` and `audit_retention_months` (null = the plan's own), set with
--    the Plan action of the operator console. The runtime role reads them with the other plan columns (entitlements).
--
-- 2. `app.plan_usage`: one row per organisation (tenant table, FORCE RLS like every other one; the primary key is the
--    tenant id, so the row is found by the RLS context alone):
--      - `storage_bytes`, the bytes of the organisation's stored files: the size of every attachment whose object
--        exists (not purged, not deleted as infected). Kept by the trigger below on every insert, size change, scan
--        result, purge and delete of `app.attachment`, in the transaction of that change; `storage_reconciled_at`
--        when the daily job (`plan.limits-check`) last recounted it from the rows. A row that was never reconciled
--        (every organisation that existed before this migration) is recounted the first time an upload checks it.
--      - the audit retention the purge applies (`audit_max_months`; null = not evaluated yet = the service maximum,
--        so nothing is ever purged before the daily job has looked) and a reduction announced to the Administrators
--        but not applied yet (`audit_pending_months`, `audit_notice_at`, `audit_purge_from`): a smaller plan never
--        shortens the log at once, only after the notice (30 days, `AUDIT_RETENTION_NOTICE_DAYS`).
--    Grants: `app_user` SELECT, INSERT, UPDATE (uploads, the daily job, the plan page); `app_retention` SELECT and
--    DELETE (every tenant table, 0241) and UPDATE of `storage_bytes` and `updated_at` only (the trigger runs when the
--    organisation purge or a person's erasure deletes attachments).
--
-- 3. `identity.billing_subscription` gains the sweep of paid but unfinished sign-ups (ED-79 question 5): a Razorpay
--    subscription paid for a sign-up or an in-app creation whose organisation was never created is cancelled and
--    refunded after 7 days (`abandoned_at`, `refund_status`, `refund_id`, `refund_note`), or left as a task for the
--    operators when the refund needs a person (`manual`, then `resolved_at` / `resolved_by` when an operator has done
--    it). The operator role may update only those two columns (and `refund_status`).
--
-- Expand-only (ED-64): new columns (nullable or with defaults), a new table, a trigger, grants. Migration range
-- 0600-0619 belongs to the plan limits.

alter table identity.tenant_plan
  add column storage_limit_bytes    bigint
    check (storage_limit_bytes is null or storage_limit_bytes between 0 and 109951162777600),
  add column audit_retention_months integer
    check (audit_retention_months is null or audit_retention_months between 1 and 120);
comment on column identity.tenant_plan.storage_limit_bytes is
  'Override of the plan''s storage quota in bytes (Enterprise by agreement); null = the plan''s own (ED-81).';
comment on column identity.tenant_plan.audit_retention_months is
  'Override of the plan''s longest audit retention in months; null = the plan''s own (ED-81).';
grant select (storage_limit_bytes, audit_retention_months) on identity.tenant_plan to app_user;

create table app.plan_usage (
  tenant_id             uuid primary key references app.tenant (id),
  storage_bytes         bigint not null default 0 check (storage_bytes >= 0),
  storage_reconciled_at timestamptz,
  audit_max_months      integer check (audit_max_months is null or audit_max_months between 1 and 1200),
  audit_pending_months  integer check (audit_pending_months is null or audit_pending_months between 1 and 1200),
  audit_notice_at       timestamptz,
  audit_purge_from      date,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check ((audit_pending_months is null) = (audit_purge_from is null)),
  check ((audit_pending_months is null) = (audit_notice_at is null))
);
select app.apply_tenant_conventions('app.plan_usage', 'select, insert, update', 'tenant_id');
grant update (storage_bytes, updated_at) on app.plan_usage to app_retention;
comment on table app.plan_usage is
  'tenant: the organisation''s counted usage of its plan (stored file bytes, kept by a trigger on attachment and recounted daily) and the audit retention the purge applies, with a reduction announced but not applied yet (ED-81)';

-- The bytes an attachment row holds in storage: its declared size while the object exists (the presigned upload is
-- signed for that exact size; a purged or infected object is gone).
create function app.attachment_stored_bytes(p_size bigint, p_scan text, p_purged timestamptz) returns bigint
language sql immutable set search_path = pg_catalog as $$
  select case when p_purged is null and p_scan <> 'infected' then p_size else 0 end
$$;

create function app.attachment_storage_count() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare
  v_delta  bigint := 0;
  v_tenant uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_delta := v_delta - app.attachment_stored_bytes(old.size_bytes, old.scan_status, old.purged_at);
    v_tenant := old.tenant_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_delta := v_delta + app.attachment_stored_bytes(new.size_bytes, new.scan_status, new.purged_at);
    v_tenant := new.tenant_id;
  end if;
  if v_delta > 0 then
    insert into app.plan_usage (tenant_id, storage_bytes) values (v_tenant, v_delta)
    on conflict (tenant_id) do update
      set storage_bytes = app.plan_usage.storage_bytes + excluded.storage_bytes, updated_at = now();
  elsif v_delta < 0 then
    -- never an insert: the organisation purge deletes the row in the same statement as its attachments
    update app.plan_usage set storage_bytes = greatest(0, storage_bytes + v_delta), updated_at = now()
     where tenant_id = v_tenant;
  end if;
  return null;
end
$$;
create trigger attachment_storage_count
  after insert or delete or update of size_bytes, scan_status, purged_at on app.attachment
  for each row execute function app.attachment_storage_count();

alter table identity.billing_subscription
  add column abandoned_at  timestamptz,
  add column refund_status text check (refund_status is null or refund_status in ('refunded','manual','not_needed')),
  add column refund_id     text check (refund_id is null or length(refund_id) <= 100),
  add column refund_note   text check (refund_note is null or length(refund_note) <= 500),
  add column resolved_at   timestamptz,
  add column resolved_by   text check (resolved_by is null or length(resolved_by) <= 320);
create index billing_subscription_unfinished_idx on identity.billing_subscription (verified_at)
  where tenant_id is null and verified_at is not null and abandoned_at is null;
comment on column identity.billing_subscription.abandoned_at is
  'When the sweep of paid but unfinished sign-ups cancelled this subscription (no organisation after 7 days, ED-81).';
grant update (refund_status, resolved_at, resolved_by) on identity.billing_subscription to app_operator;
