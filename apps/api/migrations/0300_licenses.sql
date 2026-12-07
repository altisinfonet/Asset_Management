-- 0300_licenses [M5-LIC-01..03; ED-66]: software licences, their seats, and the expiry and warranty alert ledger.
--
-- `app.license` is one licence (a product with a number of seats): product name, publisher (manufacturer), vendor,
-- an optional licence-kind category, the key ENVELOPE-ENCRYPTED by the api (`key_secret`, the SecretBox format of
-- M1-PLAT-08 bound to the tenant and the licence: never stored in clear, never returned by a list or a read, shown
-- only by `POST /v1/licenses/{id}/reveal-key`, which needs `license:reveal` and is audited), seats, order number,
-- purchase date and cost, expiry date, "licensed to", notes. Licences are ORGANISATION-WIDE (no location column):
-- the licence permissions are org-only (a location-scoped role assignment never grants them; ED-66).
--
-- `app.license_seat` is one seat held by a person OR an asset for a period: `unassigned_at` null = in use. An
-- unassignment closes the row (the history stays); a reassignment closes it and opens a new one in the same
-- transaction. The insert trigger locks the licence row (FOR UPDATE) and refuses a seat beyond `seats`
-- (check_violation), so concurrent assignments can never hold more seats than the licence has. Lowering `seats`
-- below the seats in use is allowed (a renewal with fewer seats): the licence is then "over-assigned" until seats
-- are freed, and no new seat can be assigned. A person or an asset holds at most one seat of a licence at a time.
--
-- `app.expiry_alert` is the ledger of the daily `expiry.alerts` job (M5-LIC-03): one row per subject (a licence's
-- expiry, an asset's warranty end), expiry date and lead time; only the run that inserted the row emits the event,
-- so each alert is raised once whatever the retries or replicas. A new expiry date re-arms the alerts.
--
-- Expand-only (ED-64): new tables, functions, triggers and indexes; the import entity CHECK is widened (more values
-- allowed, every existing row still valid); the built-in roles GAIN permissions; `app.provision_tenant` is replaced
-- from the current definition (0230) with the licence permissions added.
-- Tenant tables: FORCE RLS and the tenant policy through `create_tenant_table` (app_retention gets SELECT and DELETE
-- through `apply_tenant_conventions`, 0241). Migration range 0300-0319 belongs to the licences (M5-LIC).

-- -----------------------------------------------------------------------------
-- Licences
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'license',
  $body$
    name                text not null check (length(btrim(name)) between 1 and 200),
    category_id         uuid,
    category_kind       text not null default 'license' check (category_kind = 'license'),
    manufacturer_id     uuid,
    vendor_id           uuid,
    key_secret          bytea check (key_secret is null or octet_length(key_secret) between 1 and 16384),
    seats               integer not null check (seats between 0 and 1000000),
    order_number        text check (order_number is null or length(order_number) <= 100),
    purchase_date       date,
    purchase_cost_minor bigint check (purchase_cost_minor is null or purchase_cost_minor >= 0),
    currency            text check (currency is null or currency ~ '^[A-Z]{3}$'),
    expiration_date     date,
    licensed_to         text check (licensed_to is null or length(licensed_to) <= 200),
    notes               text check (notes is null or length(notes) <= 10000),
    -- the sort key of `?sort=expiration_date` (keyset paging needs a non-null key): perpetual licences last
    expiry_sort         date generated always as (coalesce(expiration_date, date '9999-12-31')) stored,
    search_text         text generated always as (
                          lower(name || chr(31) || coalesce(order_number, '') || chr(31) || coalesce(licensed_to, ''))
                        ) stored,
    foreign key (tenant_id, category_id, category_kind) references app.category (tenant_id, id, kind),
    foreign key (tenant_id, manufacturer_id) references app.manufacturer (tenant_id, id),
    foreign key (tenant_id, vendor_id) references app.vendor (tenant_id, id),
    check (purchase_cost_minor is null or currency is not null)
  $body$,
  'select, insert, update',
  true
);
create index license_name_idx on app.license (tenant_id, name, id);
create index license_expiry_idx on app.license (tenant_id, expiry_sort, id);
create index license_vendor_idx on app.license (tenant_id, vendor_id) where vendor_id is not null;
create index license_category_idx on app.license (tenant_id, category_id) where category_id is not null;
create index license_manufacturer_idx on app.license (tenant_id, manufacturer_id) where manufacturer_id is not null;

-- -----------------------------------------------------------------------------
-- Seats
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'license_seat',
  $body$
    license_id     uuid not null,
    person_id      uuid,
    asset_id       uuid,
    assigned_at    timestamptz not null default now(),
    assigned_by    uuid,
    note           text check (note is null or length(note) <= 2000),
    unassigned_at  timestamptz,
    unassigned_by  uuid,
    unassign_note  text check (unassign_note is null or length(unassign_note) <= 2000),
    foreign key (tenant_id, license_id) references app.license (tenant_id, id),
    foreign key (tenant_id, person_id) references app.person (tenant_id, id),
    foreign key (tenant_id, asset_id) references app.asset (tenant_id, id),
    constraint license_seat_one_holder check ((person_id is null) <> (asset_id is null)),
    constraint license_seat_period check (unassigned_at is null or unassigned_at >= assigned_at)
  $body$,
  'select, insert, update'
);
-- seats in use of a licence (the count of every list page, the trigger below)
create index license_seat_active_idx on app.license_seat (tenant_id, license_id) where unassigned_at is null;
-- the history of a licence, newest first
create index license_seat_license_idx on app.license_seat (tenant_id, license_id, assigned_at desc, id desc);
-- one seat of a licence per holder at a time; "the licences of this person / asset"
create unique index license_seat_person_uq on app.license_seat (tenant_id, license_id, person_id)
  where person_id is not null and unassigned_at is null;
create unique index license_seat_asset_uq on app.license_seat (tenant_id, license_id, asset_id)
  where asset_id is not null and unassigned_at is null;
create index license_seat_person_idx on app.license_seat (tenant_id, person_id) where person_id is not null;
create index license_seat_asset_idx on app.license_seat (tenant_id, asset_id) where asset_id is not null;

-- Refuses a seat beyond the licence's seats. Serialises on the licence row, so concurrent assignments can never
-- hold more seats than the licence has; an archived licence takes no new seat.
create function app.license_seat_check_free() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare
  v_seats    integer;
  v_archived timestamptz;
  v_used     integer;
begin
  select l.seats, l.archived_at into v_seats, v_archived
    from app.license l
   where l.tenant_id = new.tenant_id and l.id = new.license_id
     for update;                                           -- serialises concurrent assignments
  if not found then
    raise exception 'licence % not found', new.license_id using errcode = 'foreign_key_violation';
  end if;
  if v_archived is not null then
    raise exception 'licence seat refused: the licence is archived' using errcode = 'check_violation';
  end if;
  select count(*) into v_used
    from app.license_seat s
   where s.tenant_id = new.tenant_id and s.license_id = new.license_id and s.unassigned_at is null;
  if v_used + 1 > v_seats then
    raise exception 'no free licence seat: % of % in use', v_used, v_seats using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger license_seat_check_free before insert on app.license_seat
  for each row when (new.unassigned_at is null)
  execute function app.license_seat_check_free();

-- A seat's holder and start never change, and a closed seat stays closed (the history is kept as it happened).
create function app.license_seat_guard() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.license_id is distinct from old.license_id or new.person_id is distinct from old.person_id
     or new.asset_id is distinct from old.asset_id or new.assigned_at is distinct from old.assigned_at
     or new.assigned_by is distinct from old.assigned_by then
    raise exception 'a licence seat keeps its licence, holder and start; unassign it and assign a new one'
      using errcode = 'check_violation';
  end if;
  if old.unassigned_at is not null and new.unassigned_at is distinct from old.unassigned_at then
    raise exception 'an unassigned licence seat stays unassigned' using errcode = 'check_violation';
  end if;
  return null;
end
$$;
-- AFTER, so that the foreign keys (their RI triggers sort before it by name) answer a reference into another
-- tenant with 23503 first; the exception still undoes the statement.
create trigger license_seat_guard after update on app.license_seat
  for each row execute function app.license_seat_guard();

-- -----------------------------------------------------------------------------
-- Expiry and warranty alert ledger (M5-LIC-03)
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'expiry_alert',
  $body$
    subject_type  text not null check (subject_type in ('license', 'asset_warranty')),
    subject_id    uuid not null,
    expires_on    date not null,
    lead_days     integer not null check (lead_days between 0 and 365),
    alert_date    date not null
  $body$,
  'select, insert'
);
create unique index expiry_alert_once_uq
  on app.expiry_alert (tenant_id, subject_type, subject_id, expires_on, lead_days);

-- -----------------------------------------------------------------------------
-- Imports: licences and licence seats (M5-LIC-04). Widening the CHECK keeps every existing row valid.
-- -----------------------------------------------------------------------------

alter table app.import_job drop constraint import_job_entity_type_check,
  add constraint import_job_entity_type_check
  check (entity_type in ('asset', 'person', 'location', 'department', 'license', 'license_seat'));
alter table app.import_template drop constraint import_template_entity_type_check,
  add constraint import_template_entity_type_check
  check (entity_type in ('asset', 'person', 'location', 'department', 'license', 'license_seat'));

-- -----------------------------------------------------------------------------
-- Permissions (ED-66): every built-in role reads licences (never the keys); the Asset manager manages them and may
-- reveal a key; the Administrator holds `*`. The licence permissions are org-only (src/auth/permissions.ts).
-- -----------------------------------------------------------------------------

-- compatible: only APPENDS three new permission strings to the built-in roles of every organisation; the previous release never checks them, and every permission it checks is unchanged
do $$
declare
  t uuid;
begin
  for t in select tenant_id from identity.tenant_directory loop
    perform set_config('app.tenant_id', t::text, true);
    update app.role
       set permissions = permissions || array['license:read']
     where is_builtin and key in ('asset_manager', 'technician', 'auditor', 'viewer')
       and not ('license:read' = any (permissions));
    update app.role
       set permissions = permissions || array['license:manage', 'license:reveal']
     where is_builtin and key = 'asset_manager'
       and not ('license:manage' = any (permissions));
  end loop;
  perform set_config('app.tenant_id', '', true);
end
$$;

-- app.provision_tenant, from the CURRENT definition (0230); the only changes are `license:read` in the read set of
-- every built-in role and `license:manage`, `license:reveal` for the Asset manager.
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
                       'view:share','export:run','department:manage','license:manage','license:reveal'] || v_stocktake, true),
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
