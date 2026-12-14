-- 0740_tenant_time_zone [M6-TOPS-07, ED-84]: the organisation's time zone, its "today" in SQL, and the ledger of the
-- daily jobs that run at a local hour.
--
-- Until now the tenant day was UTC (ED-21): "today", overdue and due today, the report buckets and the hour of the
-- daily mails all followed UTC, so for an organisation in India (UTC+05:30) a loan became overdue at 05:30 and the
-- reminders arrived at a UTC hour. Now:
--   - `app.tenant.time_zone`: an IANA name (the list of @assettracker/schemas `TIME_ZONES`; the application validates
--     it, an e2e test checks that Postgres knows every name of that list). Existing organisations start on India time
--     (`Asia/Kolkata`, the founder's decision of 2026-12-11); a new organisation takes the creating browser's zone.
--   - `app.tenant_time_zone()` and `app.tenant_today()`: the zone and the calendar day of the organisation of the
--     transaction (`app.tenant_id`), read through the tenant row's RLS policy (a tenant sees only its own row). Queries
--     use `(select app.tenant_today())` in place of `(now() at time zone 'UTC')::date` (the sub-select is evaluated
--     once per statement). Outside a tenant transaction both are null: the caller decides (fail closed, never UTC).
--   - `app.v_asset_depreciation` counts the elapsed months up to the organisation's today (re-created, same columns).
--   - `app.daily_job_run`: one row per organisation, daily job and LOCAL day. The hourly producers of the daily jobs
--     (loan alerts, expiry alerts, the digest, the plan-limits notices) enqueue a run every hour; the run does its
--     work only when the organisation's local hour is 08:00 or later and it inserts this day's row (unique), in the
--     same transaction as the work. So each organisation gets its mails once per local day at about 08:00 its time,
--     a missed hour is caught up later the same day, and a retry or a second scheduler cannot send twice.
--
-- Expand-only (ED-64): a column with a constant default (no table rewrite on Postgres 11+), two new functions, a new
-- table, a view re-created with the same columns. The previous release never reads them. Migration range 0740-0729 belongs to this change.

alter table app.tenant
  add column time_zone text not null default 'Asia/Kolkata'
    check (length(time_zone) between 1 and 64 and time_zone ~ '^[A-Za-z][A-Za-z0-9_+/-]*$');

comment on column app.tenant.time_zone is
  'ED-84: IANA time zone of the organisation: its day (today, overdue, report buckets) and the hour of its daily mails.';

create function app.tenant_time_zone() returns text
  language sql stable parallel safe
  set search_path = pg_catalog, pg_temp
as $$
  select t.time_zone from app.tenant t
   where t.id = nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

create function app.tenant_today() returns date
  language sql stable parallel safe
  set search_path = pg_catalog, pg_temp
as $$
  select (now() at time zone t.time_zone)::date from app.tenant t
   where t.id = nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

comment on function app.tenant_today() is
  'ED-84: the calendar day of now() in the time zone of the organisation of the transaction (null without one).';

create table app.daily_job_run (
  id         uuid primary key,
  tenant_id  uuid not null references app.tenant (id),
  job        text not null check (job ~ '^[a-z][a-z0-9_.-]{1,62}$'),
  local_date date not null,                               -- the organisation's day the run was for
  ran_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, job, local_date)
);
select app.apply_tenant_conventions('app.daily_job_run', 'select, insert');

-- The depreciation view counts the elapsed months up to the organisation's today (it was the UTC day). Same columns
-- in the same order (`a.*` expands to the same asset columns as in 0380): an expand. Without a tenant (the owner's
-- queries) it falls back to the UTC day as before. The scalar sub-select is computed once per statement (an InitPlan),
-- not once per asset row of the lateral join.
create or replace view app.v_asset_depreciation with (security_invoker = true) as
select a.*,
       s.months as dep_months,
       s.months_source as dep_months_source,
       s.residual_minor as dep_residual_minor,
       s.elapsed_months as dep_elapsed_months,
       case when s.months is null or a.purchase_cost_minor is null or a.purchase_date is null then null
            when s.elapsed_months >= s.months then s.residual_minor
            else a.purchase_cost_minor
                 - round((a.purchase_cost_minor - s.residual_minor)::numeric * s.elapsed_months / s.months)::bigint
       end as dep_value_minor,
       case when s.months is null or a.purchase_date is null then null
            else (a.purchase_date + make_interval(months => s.months))::date
       end as dep_end_date
  from app.asset a
  left join app.asset_model m on m.tenant_id = a.tenant_id and m.id = a.model_id
  cross join lateral (
    select coalesce(a.depreciation_months, m.default_depreciation_months) as months,
           case when a.depreciation_months is not null then 'asset'
                when m.default_depreciation_months is not null then 'model' end as months_source,
           least(a.purchase_cost_minor,
                 coalesce(a.residual_value_minor,
                          round(a.purchase_cost_minor::numeric * m.residual_percent / 100)::bigint,
                          0)) as residual_minor,
           case when a.purchase_date is null then null
                else greatest(0, ((date_part('year', t.today) - date_part('year', a.purchase_date)) * 12
                                  + date_part('month', t.today) - date_part('month', a.purchase_date)
                                  - case when date_part('day', t.today) < date_part('day', a.purchase_date)
                                         then 1 else 0 end)::integer)
           end as elapsed_months
      from (select coalesce((select app.tenant_today()), (now() at time zone 'UTC')::date) as today) t
  ) s;

grant execute on function app.tenant_time_zone() to app_user;
grant execute on function app.tenant_today() to app_user;
