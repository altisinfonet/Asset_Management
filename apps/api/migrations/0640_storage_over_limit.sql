-- 0640_storage_over_limit [M6-TOPS-03; ED-81, amended 2026-12-10]: since when an organisation stores more files than its
-- plan includes, and when its Administrators were last reminded.
--
-- An organisation can be over its plan's file storage without having uploaded anything: it moved to a smaller plan
-- (Starter 10 GB to Free 1 GB), its contract lapsed, or the operator lowered an agreed quota. Nothing is deleted then
-- (ED-81 founder question 8: only new uploads are refused). The founder's rule of 2026-12-10 adds reminders now, and a
-- clean-up after 12 months over the limit later (backlog M6-TOPS-05, not built); both need the date the organisation
-- went over, which is data, not something to derive:
--   - `storage_over_since`: set by the daily `plan.limits-check` job when the counted bytes first exceed the plan's
--     storage, cleared (null) when they are back at or under it. A new period starts the next time it goes over.
--   - `storage_reminded_at`: when the Administrators last got the reminder (`plan.storage_over_limit`): once when the
--     organisation first goes over, then at most once a month while it stays over. Cleared with the date.
-- Both are written only by the daily job (and read by `GET /v1/plan`) in the organisation's own transaction, through
-- the table grant `app_user` already has (0600). The retention role keeps its column-only UPDATE.
--
-- Expand-only (ED-64): two nullable columns. Migration range 0640-0649 belongs to this change.

alter table app.plan_usage
  add column storage_over_since   timestamptz,
  add column storage_reminded_at  timestamptz;
comment on column app.plan_usage.storage_over_since is
  'When the stored bytes first went over the plan''s storage (set by the daily plan.limits-check; null = not over). ED-81, 2026-12-10.';
comment on column app.plan_usage.storage_reminded_at is
  'When the Administrators were last reminded that the organisation is over its plan''s storage (at most monthly). ED-81, 2026-12-10.';
