-- 0680_operator_audit_filters [ED-58 amendment of 2026-12-11]: indexes for the filters of the operator audit log.
--
-- The operator console's Audit log (GET /v1/operator/audit-events, and its CSV export) now filters by operator and
-- by action, and groups the requests of each support session (`operator.support.request`, one entry per request of
-- a session: the biggest part of the table once support sessions are used). Both read newest first on (at, id):
--   - `operator_audit_operator_idx`: one operator's entries (scheduler, CLI and Razorpay entries have no operator);
--   - `operator_audit_action_idx`: one action's entries; the grouping reads every support request in the filters
--     through it instead of the whole table.
-- The organisation filter already has `operator_audit_tenant_idx` (0232); the outcome and time filters ride on these.
--
-- Expand-only (ED-64): two new non-unique indexes on a control-plane table that holds operator actions only (small;
-- a plain CREATE INDEX holds writes for the moment it takes). Migration range 0680-0689 belongs to this change.

create index operator_audit_operator_idx on identity.operator_audit (operator_id, at desc, id desc)
  where operator_id is not null;
create index operator_audit_action_idx on identity.operator_audit (action, at desc, id desc);
