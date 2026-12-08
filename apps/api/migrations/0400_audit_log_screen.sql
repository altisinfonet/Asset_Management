-- 0400_audit_log_screen [M5-AUD-01/02; ED-73]: the audit log screen, its export and the organisation's audit retention.
--
-- 1. `export_job` also accepts the resource `audit_log` (the filters of `GET /v1/audit-log`; CSV or XLSX).
-- 2. An index on the audit log by action, so the action filter and the facets of the screen (a loose index scan
--    over the distinct actions) never walk the organisation's whole log. The audit log is partitioned, so a
--    CONCURRENTLY build would need one statement per monthly partition (their names depend on the database's age)
--    and then the parent; built in place instead: writes to the audit log wait while it is built, which takes
--    seconds at the size of the Cloud beta (the classifier warns, ED-73 records the choice). New partitions get it
--    from the parent.
-- 3. The retention role (`app_retention`, ED-62) may INSERT into the audit log (the parent only), so that removing an
--    organisation's entries older than its retention writes the organisation's own `audit_log.purged` entry in the
--    same transaction (ED-73). It still never UPDATEs the log; `app_user` still cannot DELETE from it.
--
-- The retention period itself is an organisation setting kept in `app.tenant.settings.audit_log` (jsonb, no column).
-- Expand-only (ED-64): a widened CHECK (every existing row still valid), a new index, a new grant. Range 0400-0419
-- (M5-AUD).

alter table app.export_job drop constraint export_job_resource_check,
  add constraint export_job_resource_check
  check (resource in ('assets', 'people', 'locations', 'stocktake_items', 'report', 'audit_log'));

create index if not exists audit_log_action_idx on app.audit_log (tenant_id, action, at desc);

grant insert on app.audit_log to app_retention;
