-- 1100_sales_demo [ED-110]: the sales demo organisation in the operator console.
--
-- `identity.tenant_overview` (the operator console's snapshot, 0232) gains `demo_kind`: which demo organisation this
-- is (`sales_demo`, the one shown to prospective customers, or `app_review`, the app stores' reviewers'), NULL for an
-- ordinary one. It is copied from the organisation's settings when the overview is counted. The table-level grants of
-- 0232 cover the new column.
--
-- `app.mail_outbox` gets the status `dropped`: a mail that is deliberately not sent.
--
-- Expand-only (ED-64): a nullable column and a wider check. Migration range 1100-1119 belongs to this change.

alter table identity.tenant_overview
  add column demo_kind text check (demo_kind in ('sales_demo', 'app_review'));

alter table app.mail_outbox
  drop constraint mail_outbox_status_check,
  add constraint mail_outbox_status_check check (status in ('queued', 'sent', 'dropped'));
