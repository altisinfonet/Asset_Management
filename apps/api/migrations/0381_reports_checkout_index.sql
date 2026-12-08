-- migrate:no-transaction
-- 0381_reports_checkout_index [M5-RPT-01; ED-72]: the check-out history report lists asset check-outs newest first
-- (and between two dates); without this index the first page sorted every assignment of the organisation. Built
-- CONCURRENTLY (its own file, outside a transaction): writes to app.assignment never wait for it.
create index concurrently if not exists assignment_checked_out_idx
  on app.assignment (tenant_id, checked_out_at desc, id desc) where asset_id is not null;
