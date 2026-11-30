-- 0200_attachment_purge [ED-43]: a deleted file leaves the storage.
--
-- Until 0.2.13 `DELETE /v1/attachments/{id}` only set `archived_at`; the object and its thumbnail stayed in
-- the store for ever (ADR 0006 listed "purging objects of long-archived attachments" as a follow-up). The
-- founder's decision: remove the stored file at once. The row stays as history (who, when, the audit
-- trail); the worker job `attachment.purge`, queued in the transaction that archives the row, deletes the
-- object and the thumbnail after the commit and stamps `purged_at`. The attachment sweep queues the same
-- job for every archived row that has no `purged_at` yet: the backfill of the rows archived before this
-- release and the safety net of every other path that archives an attachment.
--
-- 1. `attachment.purged_at`: when the stored object and its thumbnail were removed. Only an archived row
--    can be purged (CHECK). The keys are kept (they are unique per tenant and the sweep can repeat a
--    delete, which is idempotent); nothing reads an archived row's keys to serve it.
-- 2. `attachment_unpurged_idx`: the sweep's query (archived, not purged yet), oldest archive first. It is
--    small: a row leaves it as soon as its purge job ran.

alter table app.attachment
  add column purged_at timestamptz,
  add constraint attachment_purged_needs_archive
    check (purged_at is null or archived_at is not null);

create index attachment_unpurged_idx
  on app.attachment (tenant_id, archived_at)
  where archived_at is not null and purged_at is null;
