-- 1120_billing_owed_refunds [M6-BILL-01; ED-85; AUDIT B.159]: a refund the payments engine owes is recorded with the
-- payment that makes it owed.
--
-- `identity.billing_refund` (0795) gets the status `owed`: an automatic refund (a payment that must not count, the GST
-- of an export, a payment refused for the customer's location, an unfinished sign-up) written in the SAME transaction
-- that records the money taken, its amount reserved on the payment, before the provider is asked. The engine sends it
-- after the commit (`owed` -> `requested`, claimed once); when the process stopped in between, the hourly renewals job
-- sends it. Before, the refund was asked after the commit only and was lost on a restart (deep audit 2026-12-30, H4).
-- The grants of 0795 cover the new status (app_identity SELECT, INSERT, UPDATE).
--
-- Expand-only (ED-64): a wider check (a small table; validated at once). Migration range 1120-1139 belongs to this change.

alter table identity.billing_refund
  drop constraint billing_refund_status_check,
  add constraint billing_refund_status_check
    check (status in ('owed', 'requested', 'pending', 'processed', 'failed'));

create index billing_refund_owed_idx on identity.billing_refund (created_at) where status = 'owed';
