-- 0895_storage_cleanup [0.8.5, M6-TOPS-05; ED-94; AUDIT B.122]: the clean-up of an organisation that stayed over its
-- plan's file storage for 12 months (ED-81 amendment "Storage over the plan"). Built switched OFF
-- (`STORAGE_CLEANUP_ENABLED=false`): the Terms of Service must state the rule first (F-11, the lawyer).
--
-- app.plan_usage, the state of one clean-up period (all null while none is under way; cleared together when the
-- organisation is back at or under its limit, which ends the period):
--   cleanup_due_on        the removal day (the organisation's local day): 12 months after `storage_over_since`, moved
--                         back when a warning went out late, so that each warning is sent at its full distance;
--   cleanup_warned_30_at  when the first warning went out (with it the full data export was started);
--   cleanup_warned_7_at   when the second warning went out;
--   cleanup_export_id     the data export started with the first warning (the removal refuses to run until it
--                         succeeded; its archive is kept until 30 days after the removal day);
--   cleanup_started_at    the removal began (a removal stopped half way is resumed, never repeated);
--   cleanup_done_at       the removal ended: at or under the limit, or blocked by files that are never removed;
--   cleanup_blocked       the files never removed kept it over the limit (the operator is told).
-- app.attachment:
--   removed_at, removed_reason  the stored object was removed by the clean-up (`over_storage`); the row stays with its
--                         name and size, `purged_at` is set with it (the storage counter's trigger subtracts the bytes).
--
-- Expand-only (ED-64): nullable columns and columns with a constant default, a check on a new column, a relaxed
-- check. Migration range
-- 0895-0899.

alter table app.plan_usage
  add column cleanup_due_on date,
  add column cleanup_warned_30_at timestamptz,
  add column cleanup_warned_7_at timestamptz,
  add column cleanup_export_id uuid,
  add column cleanup_started_at timestamptz,
  add column cleanup_done_at timestamptz,
  add column cleanup_blocked boolean not null default false;

alter table app.attachment
  add column removed_at timestamptz,
  add column removed_reason text check (removed_reason is null or removed_reason in ('over_storage'));

-- A removed file is purged without being archived (it stays listed, marked removed): the check that a purged row is
-- an archived one is relaxed to "archived, or removed by the clean-up". NOT VALID: every existing row satisfies the
-- old, narrower expression, so no scan is needed (and none holds the table's lock).
-- compatible: the new check only adds an OR branch on a column added above, so it accepts every row the old one did; the previous release never sets removed_at
alter table app.attachment
  drop constraint attachment_purged_needs_archive,
  add constraint attachment_purged_needs_archive
    check (purged_at is null or archived_at is not null or removed_at is not null) not valid;

comment on column app.attachment.removed_at is
  'the stored object was removed by the storage clean-up (M6-TOPS-05, ED-94); the row stays with its name and size';
