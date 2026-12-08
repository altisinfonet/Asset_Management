-- 0380_reports [M5-RPT-01..04; ED-72]: standard reports, their export (CSV and XLSX), the dashboard widgets and
-- straight-line depreciation.
--
-- 1. Depreciation settings (M5-RPT-04): `asset.depreciation_months` and `asset.residual_value_minor` (minor units in
--    the asset's own currency) override the model's `default_depreciation_months` (since 0010) and the new
--    `asset_model.residual_percent` (a share of the purchase cost). Nothing is stored about the CURRENT value: it is
--    computed on read by the view `app.v_asset_depreciation` (formula in ED-72 and on the view below).
-- 2. `export_job` also accepts the resource `report` (the report key travels in `filters.report`) and the format
--    `xlsx`, and remembers the columns asked for (`columns`, empty = every column).
-- 3. Permissions (ED-72): a new `report:read` for the Asset manager and the Auditor (the Administrator holds `*`); the
--    Auditor also gains `export:run` (an auditor exports the reports it reads; it could already read every list).
--    The Technician and the Viewer get no reports (the dashboard is open to every reader).
-- 4. Views for the reports, `security_invoker` (the caller's row-level security applies; the schema lint refuses any
--    other view), granted to `app_user` only: `v_asset_depreciation` and `v_open_custody`.
--
-- Expand-only (ED-64): nullable columns, a column with a constant default, widened CHECKs (every existing row still
-- valid), new views, the built-in roles GAIN permissions, `app.provision_tenant` replaced from the current definition
-- (0300). The index on assignments by check-out time is built CONCURRENTLY in 0381. Range 0380-0399 (M5-RPT).

-- -----------------------------------------------------------------------------
-- 1. Depreciation settings
-- -----------------------------------------------------------------------------

alter table app.asset
  add column depreciation_months integer check (depreciation_months is null or depreciation_months between 0 and 1200),
  add column residual_value_minor bigint check (residual_value_minor is null or residual_value_minor >= 0);

alter table app.asset_model
  add column residual_percent numeric(5, 2) check (residual_percent is null or residual_percent between 0 and 100);

-- -----------------------------------------------------------------------------
-- 2. Report exports
-- -----------------------------------------------------------------------------

alter table app.export_job drop constraint export_job_resource_check,
  add constraint export_job_resource_check
  check (resource in ('assets', 'people', 'locations', 'stocktake_items', 'report'));
alter table app.export_job drop constraint export_job_format_check,
  add constraint export_job_format_check check (format in ('csv', 'xlsx'));
alter table app.export_job
  add column columns text[] not null default '{}'::text[] check (cardinality(columns) <= 60);

-- -----------------------------------------------------------------------------
-- 3. Views
-- -----------------------------------------------------------------------------

-- Straight-line depreciation of every asset (ED-72). For an asset with a purchase cost, a purchase date and a
-- schedule (`months`: the asset's own, else its model's default):
--   residual  = the asset's residual value, else round(cost x model residual percent / 100), else 0; never above cost
--   elapsed   = whole months from the purchase date to today (UTC), 0 before the purchase date
--   current   = residual                                            when elapsed >= months (months 0 included)
--             = cost - round((cost - residual) x elapsed / months)   otherwise
-- No schedule, no cost or no purchase date: `dep_months` or the values are null (the asset does not depreciate).
-- The view is the asset row (`a.*`, so a report filters it with the asset list's own conditions on alias `a` and
-- reads it once, without joining the asset table to itself) plus the `dep_*` columns. "Whole months" is the month
-- difference minus one when today's day of the month is before the purchase day (the months of `age()`).
create view app.v_asset_depreciation with (security_invoker = true) as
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
      from (select (now() at time zone 'UTC')::date as today) t
  ) s;

-- The open custody of every asset (one row per asset checked out: the open assignment is unique per asset) with the
-- holder's name and kind. Used by the assignee, overdue and loaner reports.
create view app.v_open_custody with (security_invoker = true) as
select s.tenant_id,
       s.id as assignment_id,
       s.asset_id,
       s.loaner_pool_id,
       case when s.person_id is not null then 'person'
            when s.location_id is not null then 'location'
            else 'asset' end as holder_type,
       coalesce(s.person_id, s.location_id, s.target_asset_id) as holder_id,
       coalesce(p.display_name, l.name, ta.asset_tag) as holder_name,
       p.email as holder_email,
       p.department_id as holder_department_id,
       s.checked_out_at,
       s.expected_return
  from app.assignment s
  left join app.person p on p.tenant_id = s.tenant_id and p.id = s.person_id
  left join app.location l on l.tenant_id = s.tenant_id and l.id = s.location_id
  left join app.asset ta on ta.tenant_id = s.tenant_id and ta.id = s.target_asset_id
 where s.asset_id is not null and s.checked_in_at is null;

grant select on app.v_asset_depreciation, app.v_open_custody to app_user;

-- -----------------------------------------------------------------------------
-- 4. Permissions (ED-72)
-- -----------------------------------------------------------------------------

-- compatible: only APPENDS permission strings to the built-in roles of every organisation (report:read for the Asset manager and the Auditor, export:run for the Auditor); the previous release never checks report:read, and export:run only widens what an Auditor may already read into a file
do $$
declare
  t uuid;
begin
  for t in select tenant_id from identity.tenant_directory loop
    perform set_config('app.tenant_id', t::text, true);
    update app.role
       set permissions = permissions || array['report:read']
     where is_builtin and key in ('asset_manager', 'auditor')
       and not ('report:read' = any (permissions));
    update app.role
       set permissions = permissions || array['export:run']
     where is_builtin and key = 'auditor'
       and not ('export:run' = any (permissions));
  end loop;
  perform set_config('app.tenant_id', '', true);
end
$$;

-- app.provision_tenant, from the CURRENT definition (0300); the only changes are `report:read` for the Asset manager
-- and the Auditor and `export:run` for the Auditor.
-- Any later migration that replaces it again MUST start from THIS definition.
create or replace function app.provision_tenant(
  p_tenant_id     uuid,
  p_name          text,
  p_slug          text,
  p_base_currency text default 'USD',
  p_cell          text default 'us-1'
) returns uuid
language plpgsql set search_path = pg_catalog as $$
declare
  v_read text[] := array[
    'asset:read','catalog:read','location:read','person:read','accessory:read','consumable:read',
    'loaner:read','repair:read','import:read','attachment:read','company:read','search:read',
    'department:read','license:read'];
  v_stocktake text[] := array['stocktake:read','stocktake:manage'];
begin
  if p_tenant_id is distinct from nullif(current_setting('app.tenant_id', true), '')::uuid then
    raise exception 'app.tenant_id must be set to the new tenant id before provisioning'
      using errcode = 'insufficient_privilege';
  end if;

  insert into app.tenant (id, name, base_currency, cell) values (p_tenant_id, p_name, p_base_currency, p_cell);
  insert into identity.tenant_directory (tenant_id, slug, cell) values (p_tenant_id, p_slug, p_cell);

  -- default company: every company_id column is populated with it until multi-company ships (v2)
  insert into app.company (id, tenant_id, name, is_default) values (gen_random_uuid(), p_tenant_id, p_name, true);

  -- built-in roles (custom roles are v2)
  insert into app.role (id, tenant_id, key, name, description, permissions, is_builtin) values
    (gen_random_uuid(), p_tenant_id, 'tenant_admin',  'Administrator',  'Full access to the tenant', array['*'], true),
    (gen_random_uuid(), p_tenant_id, 'asset_manager', 'Asset manager',  'Manage the registry, check-outs, imports and reports',
       v_read || array['asset:create','asset:update','asset:delete','asset:checkout','asset:checkin','asset:transfer','asset:label',
                       'catalog:manage','location:manage','person:manage','accessory:manage','accessory:checkout',
                       'consumable:manage','consumable:adjust','loaner:manage','loaner:checkout','repair:manage',
                       'import:run','attachment:write','audit:read','user:read','role:read',
                       'view:share','export:run','department:manage','license:manage','license:reveal'] || v_stocktake
       || array['report:read'], true),
    (gen_random_uuid(), p_tenant_id, 'technician',    'Technician',     'Field flows: scan, check-out/in, transfer, repair log, photos',
       v_read || array['asset:update','asset:checkout','asset:checkin','asset:transfer','asset:label','accessory:checkout',
                       'consumable:adjust','loaner:checkout','repair:manage','attachment:write'] || v_stocktake, true),
    (gen_random_uuid(), p_tenant_id, 'auditor',       'Auditor',        'Read-only including the audit log; runs stocktakes',
       v_read || array['audit:read','user:read','role:read'] || v_stocktake || array['report:read','export:run'], true),
    (gen_random_uuid(), p_tenant_id, 'viewer',        'Viewer',         'Read-only access to the registry', v_read, true);

  -- configurable status labels mapped to fixed state types
  insert into app.status_label (id, tenant_id, name, state_type, color, position, is_default) values
    (gen_random_uuid(), p_tenant_id, 'Ready to deploy', 'deployable',   '#2e7d32', 10, true),
    (gen_random_uuid(), p_tenant_id, 'Deployed',        'deployed',     '#1565c0', 20, false),
    (gen_random_uuid(), p_tenant_id, 'Pending',         'pending',      '#f9a825', 30, false),
    (gen_random_uuid(), p_tenant_id, 'In repair',       'undeployable', '#ef6c00', 40, false),
    (gen_random_uuid(), p_tenant_id, 'Broken',          'undeployable', '#c62828', 50, false),
    (gen_random_uuid(), p_tenant_id, 'Retired',         'archived',     '#616161', 60, false),
    (gen_random_uuid(), p_tenant_id, 'Lost or stolen',  'lost',         '#6a1b9a', 70, false);

  return p_tenant_id;
end
$$;
grant execute on function app.provision_tenant(uuid, text, text, text, text) to app_user;
