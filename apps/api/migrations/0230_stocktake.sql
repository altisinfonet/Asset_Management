-- 0230_stocktake [M3-STK-01; ED-03, ED-51]: the stocktake (a counting session over a location subtree,
-- a saved filter or a category), its items (the expected set snapshotted at start, plus every
-- unexpected or unknown scan), the two permissions and the CSV export of a stocktake's items.
-- Source of truth for the shapes: docs/engineering/schema.sql. Migration range 0230-0239 belongs to
-- this change.
--
-- 1. `app.stocktake`: name, status (open -> in_progress -> completed | cancelled), what defined the
--    expected set (location_id with or without its sublocations, category_id, the saved view it came
--    from and the filters as they were used), who started, completed or cancelled it and when. The
--    counts are not stored: they are read from the items (one indexed aggregate), so two phones
--    scanning at once never contend for the session row.
-- 2. `app.stocktake_item`: one row per expected asset (the snapshot) and one per unexpected or unknown
--    scan. `result` is null while an expected asset is not yet counted. The partial unique indexes make
--    a second scan of the same asset (or the same unknown code) by anyone a no-op, never a second row:
--    no double counting under concurrency. `resolution` is what completing the stocktake did about the
--    item (mark lost, move to the scanned location, ignore).
-- 3. Permissions `stocktake:read` and `stocktake:manage` for the Asset manager, the Technician and the
--    Auditor (founder decision 2026-12-01: never a Viewer; the Administrator holds `*`). Existing
--    tenants are updated in place; app.provision_tenant is replaced from its CURRENT definition (0100).
-- 4. `export_job.resource` also accepts `stocktake_items` (the variance CSV, M3-STK-03).

-- -----------------------------------------------------------------------------
-- The session
-- -----------------------------------------------------------------------------

create table app.stocktake (
  id                   uuid primary key,
  tenant_id            uuid not null references app.tenant (id),
  name                 text not null check (length(btrim(name)) between 1 and 200),
  status               text not null default 'open'
                         check (status in ('open', 'in_progress', 'completed', 'cancelled')),
  location_id          uuid,                                  -- the place counted (null: a filter or category only)
  include_sublocations boolean not null default true,
  category_id          uuid,
  saved_view_id        uuid,                                  -- informational: the view the filters came from
  filters              jsonb not null default '{}'::jsonb,    -- the asset-list filters the snapshot used
  note                 text check (note is null or length(note) <= 2000),
  started_at           timestamptz not null default now(),
  started_by           uuid,
  completed_at         timestamptz,
  completed_by         uuid,
  cancelled_at         timestamptz,
  cancelled_by         uuid,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid,
  updated_by           uuid,
  version              integer not null default 1,
  unique (tenant_id, id),
  foreign key (tenant_id, location_id)   references app.location (tenant_id, id),
  foreign key (tenant_id, category_id)   references app.category (tenant_id, id),
  foreign key (tenant_id, saved_view_id) references app.saved_view (tenant_id, id) on delete set null (saved_view_id),
  foreign key (tenant_id, started_by)    references app.user_account (tenant_id, id),
  foreign key (tenant_id, completed_by)  references app.user_account (tenant_id, id),
  foreign key (tenant_id, cancelled_by)  references app.user_account (tenant_id, id),
  check ((status = 'completed') = (completed_at is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null))
);
-- the lists: open sessions first, newest first
create index stocktake_status_idx on app.stocktake (tenant_id, status, started_at desc, id desc);
create index stocktake_location_idx on app.stocktake (tenant_id, location_id) where location_id is not null;
select app.apply_tenant_conventions('app.stocktake');

-- -----------------------------------------------------------------------------
-- The items: the expected set and every unexpected or unknown scan
-- -----------------------------------------------------------------------------

create table app.stocktake_item (
  id                   uuid primary key,
  tenant_id            uuid not null references app.tenant (id),
  stocktake_id         uuid not null,
  asset_id             uuid,                                  -- null: an unknown code (no asset the caller may see)
  code                 text check (code is null or length(code) between 1 and 200),
  -- stored lower-cased key of an unknown code: one row per code and session
  code_key             text generated always as (lower(btrim(code))) stored,
  expected             boolean not null,                      -- part of the snapshot taken at start
  expected_location_id uuid,                                  -- where the asset was registered (at start, or at the scan)
  result               text check (result in ('found', 'missing', 'unexpected', 'unknown')),
  method               text check (method in ('scan', 'manual')),
  scanned_location_id  uuid,                                  -- where it was counted (the session's place or the one sent)
  counted_at           timestamptz,
  counted_by           uuid,
  resolution           text check (resolution in ('mark_lost', 'move', 'ignore')),
  resolution_status    text check (resolution_status in ('applied', 'failed')),
  resolution_error     text check (resolution_error is null or length(resolution_error) <= 500),
  resolved_at          timestamptz,
  resolved_by          uuid,
  created_at           timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, stocktake_id)         references app.stocktake (tenant_id, id),
  foreign key (tenant_id, asset_id)             references app.asset (tenant_id, id),
  foreign key (tenant_id, expected_location_id) references app.location (tenant_id, id),
  foreign key (tenant_id, scanned_location_id)  references app.location (tenant_id, id),
  foreign key (tenant_id, counted_by)           references app.user_account (tenant_id, id),
  foreign key (tenant_id, resolved_by)          references app.user_account (tenant_id, id),
  -- an expected row is an asset; an unknown row is a code without an asset; an unexpected row is an asset
  check (not expected or asset_id is not null),
  check ((result = 'unknown') = (asset_id is null)),
  check (expected or result in ('unexpected', 'unknown')),
  check (not expected or result is null or result in ('found', 'missing')),
  check ((result is null) = (counted_at is null)),
  check ((resolution is null) = (resolved_at is null))
);
create unique index stocktake_item_asset_uq on app.stocktake_item (tenant_id, stocktake_id, asset_id)
  where asset_id is not null;
create unique index stocktake_item_code_uq on app.stocktake_item (tenant_id, stocktake_id, code_key)
  where asset_id is null;
-- the counts and the per-result lists of one session
create index stocktake_item_result_idx on app.stocktake_item (tenant_id, stocktake_id, result);
-- "which stocktakes counted this asset" (the asset's own record, the FK)
create index stocktake_item_asset_idx on app.stocktake_item (tenant_id, asset_id) where asset_id is not null;
select app.apply_tenant_conventions('app.stocktake_item');

-- -----------------------------------------------------------------------------
-- The variance CSV is an export of its own resource
-- -----------------------------------------------------------------------------

alter table app.export_job drop constraint export_job_resource_check;
alter table app.export_job add constraint export_job_resource_check
  check (resource in ('assets', 'people', 'locations', 'stocktake_items'));

-- -----------------------------------------------------------------------------
-- Permissions (founder decision 2026-12-01; ED-51)
-- -----------------------------------------------------------------------------

do $$
declare
  t uuid;
begin
  for t in select tenant_id from identity.tenant_directory loop
    perform set_config('app.tenant_id', t::text, true);
    update app.role
       set permissions = permissions || array['stocktake:read', 'stocktake:manage']
     where is_builtin and key in ('asset_manager', 'technician', 'auditor')
       and not ('stocktake:manage' = any (permissions));
    update app.role
       set description = 'Read-only including the audit log; runs stocktakes'
     where is_builtin and key = 'auditor' and description = 'Read-only including the audit log';
  end loop;
  perform set_config('app.tenant_id', '', true);
end
$$;

-- app.provision_tenant, from the CURRENT definition (0100); the only changes are the two stocktake
-- permissions of the Asset manager, the Technician and the Auditor, and the Auditor's description.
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
    'department:read'];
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
                       'view:share','export:run','department:manage'] || v_stocktake, true),
    (gen_random_uuid(), p_tenant_id, 'technician',    'Technician',     'Field flows: scan, check-out/in, transfer, repair log, photos',
       v_read || array['asset:update','asset:checkout','asset:checkin','asset:transfer','asset:label','accessory:checkout',
                       'consumable:adjust','loaner:checkout','repair:manage','attachment:write'] || v_stocktake, true),
    (gen_random_uuid(), p_tenant_id, 'auditor',       'Auditor',        'Read-only including the audit log; runs stocktakes',
       v_read || array['audit:read','user:read','role:read'] || v_stocktake, true),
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
