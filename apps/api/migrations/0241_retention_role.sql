-- 0241_retention_role [M4-DB-02; ED-62, after ED-06]: a dedicated role for what must DELETE or DROP.
--
-- The runtime role `app_user` stays append-only on the audit log and the asset history and cannot delete a
-- tenant, a person or a partition. Three jobs need exactly that, and run as `app_retention` (created by
-- docker/postgres/init/01-roles.sql; the migrator cannot create roles), through its own pool and
-- `RETENTION_DATABASE_URL` (the scheduler for the daily partition drop; the CLI for the purges), never the api or
-- the worker:
--   1. dropping the monthly partitions of `audit_log` and `asset_history` past their retention period. DROP is
--      reserved to a table's owner in PostgreSQL and SECURITY DEFINER is banned (schema lint), so the monthly
--      partitions are OWNED by `app_retention` (it can drop them; FORCE RLS still binds it, and it holds no grant on
--      any partition); the default partitions and the parents stay with `app_owner`, which is a member of
--      `app_retention` (01-roles.sql) so that `app.ensure_partitions` can hand each new partition over (PostgreSQL
--      also wants the new owner to hold CREATE on the schema at that moment: granted and revoked inside the same
--      transaction, so no other session ever sees it, and the role audit fails if it stays);
--   2. the offboarding purge of one SUSPENDED organisation: every row of every tenant table, its sign-in rows, its
--      directory and overview rows, in one transaction under the organisation's own RLS context;
--   3. erasing one person of one organisation (DPDP / DSAR): sign-in rows and personal rows deleted, the person and
--      user rows anonymised in place (column-level UPDATE below), the audit trail kept.
-- Each one is recorded in the control-plane operator audit (INSERT on identity.operator_audit), in the same
-- transaction. The role is NOBYPASSRLS: every delete runs with app.tenant_id set and is scoped by the tenant
-- policies like any other role's. The role audit (src/db/maintenance.ts) checks the set exactly.
-- Migration range 0240-0249 belongs to the database roles (M4-DB-01/02).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_retention') then
    raise exception 'role app_retention does not exist: run docker/postgres/init/01-roles.sql as the superuser first (docker compose does it in the postgres-roles service on every up; docs/engineering/database-roles.md)';
  end if;
  if not pg_has_role('app_owner', 'app_retention', 'USAGE') then
    raise exception 'app_owner is not a member of app_retention: run docker/postgres/init/01-roles.sql as the superuser first (it grants the membership the partition hand-over needs)';
  end if;
end
$$;

grant usage on schema app, identity to app_retention;

-- 1. every tenant table: read and delete (never insert); the partitioned parents only, never a partition.
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as rel from pg_class c
     where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
  loop
    execute format('grant select, delete on %s to app_retention', r.rel);
  end loop;
end
$$;

-- 2. anonymising a person in place (DSAR): exactly these columns.
grant update (display_name, first_name, last_name, email, phone, employee_ref, department, job_title, notes,
              status, archived_at)
  on app.person to app_retention;
grant update (email, display_name, status, locale, timezone, mfa_enabled, last_login_at, archived_at)
  on app.user_account to app_retention;

-- 3. the organisation's and the person's sign-in and control-plane rows.
grant select, delete on identity.login_identity, identity.credential, identity.mfa_factor,
                        identity.mfa_recovery_code, identity.session, identity.api_key_lookup,
                        identity.invitation_token, identity.external_identity, identity.security_event,
                        identity.password_reset_token, identity.mfa_challenge, identity.mobile_auth_code,
                        identity.mobile_token, identity.tenant_directory, identity.tenant_overview
  to app_retention;
grant update (status) on identity.tenant_directory to app_retention;
grant insert on identity.operator_audit to app_retention;

-- 4. the asset-delete trigger of model stock (0190) calls this function; a purge deletes the models in the same
--    statement, so it finds nothing to queue.
grant execute on function app.queue_model_stock_check(uuid, uuid[]) to app_retention;
grant execute on function app.new_event_id() to app_retention;

-- 5. a tenant table created later gets the same two privileges from the convention function (as in 0002, plus the
--    retention grant).
create or replace function app.apply_tenant_conventions(p_table regclass, p_grants text default 'select, insert, update', p_key text default 'tenant_id')
returns void language plpgsql set search_path = pg_catalog as $$
declare
  v_schema text;
  v_name   text;
  v_guard  text := app.tenant_guard();
  v_is_partition boolean;
  v_has_version boolean;
begin
  select n.nspname, c.relname, c.relispartition
    into v_schema, v_name, v_is_partition
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.oid = p_table;

  if v_schema <> 'app' then
    raise exception 'tenant tables live in schema app, not %.%', v_schema, v_name;
  end if;
  if v_is_partition then
    raise exception 'apply_tenant_conventions on partition app.%: configure the partitioned parent (partitions are handled by app.ensure_partitions)', v_name;
  end if;
  if p_key not in ('tenant_id', 'id') then
    raise exception 'p_key must be tenant_id or id';
  end if;
  if not exists (select 1 from pg_attribute a where a.attrelid = p_table and a.attname = p_key and not a.attisdropped) then
    raise exception 'table app.% has no column %', v_name, p_key;
  end if;

  execute format('alter table %s enable row level security', p_table);
  execute format('alter table %s force row level security', p_table);
  execute format('drop policy if exists tenant_isolation on %s', p_table);
  execute format('create policy tenant_isolation on %s using (%I = %s) with check (%I = %s)',
                 p_table, p_key, v_guard, p_key, v_guard);

  select exists (select 1 from pg_attribute a where a.attrelid = p_table and a.attname = 'version' and not a.attisdropped)
    into v_has_version;
  if v_has_version and not exists (select 1 from pg_trigger t where t.tgrelid = p_table and t.tgname = 'trg_touch_' || v_name) then
    execute format('create trigger %I before update on %s for each row execute function app.touch_row()',
                   'trg_touch_' || v_name, p_table);
  end if;

  if p_grants is not null and p_grants <> '' then
    execute format('grant %s on %s to app_user', p_grants, p_table);
  end if;
  -- M4-DB-02 (ED-62): the offboarding purge deletes every tenant table's rows.
  execute format('grant select, delete on %s to app_retention', p_table);
end
$$;
revoke all on function app.apply_tenant_conventions(regclass, text, text) from public;

-- 6. ensure_partitions (0180) hands every new MONTHLY partition to app_retention (the default partitions stay with
--    the owner: they are never dropped). Otherwise unchanged.
create or replace function app.ensure_partitions(p_from date, p_months integer) returns integer
language plpgsql set search_path = pg_catalog as $$
declare
  v_parent  text;
  v_start   date;
  v_name    text;
  v_created integer := 0;
  v_guard   text := app.tenant_guard();
  v_missing boolean := false;
  v_refs    text;
  v_parents text;
begin
  if p_months < 0 or p_months > 120 then
    raise exception 'p_months must be between 0 and 120';
  end if;

  -- 1. anything to do? (an idempotent call takes no lock at all)
  for v_parent in
    select c.relname::text from pg_class c
     where c.relnamespace = 'app'::regnamespace and c.relkind = 'p'
  loop
    if to_regclass('app.' || quote_ident(v_parent || '_default')) is null then
      v_missing := true;
    end if;
    for i in 0 .. p_months - 1 loop
      v_start := (date_trunc('month', p_from) + make_interval(months => i))::date;
      if to_regclass('app.' || quote_ident(v_parent || '_' || to_char(v_start, 'YYYY_MM'))) is null then
        v_missing := true;
      end if;
    end loop;
  end loop;
  if not v_missing then
    return 0;
  end if;

  -- 2. every lock up front, never waiting: referenced tables first (the order writers use), then the
  --    parents and their existing default partitions
  select string_agg(format('%I.%I', n.nspname, r.relname), ', ' order by n.nspname, r.relname)
    into v_refs
    from (select distinct con.confrelid
            from pg_constraint con
            join pg_class p on p.oid = con.conrelid
           where con.contype = 'f' and p.relkind = 'p' and p.relnamespace = 'app'::regnamespace
             and con.confrelid <> con.conrelid) f
    join pg_class r on r.oid = f.confrelid
    join pg_namespace n on n.oid = r.relnamespace;
  if v_refs is not null then
    execute format('lock table %s in share row exclusive mode nowait', v_refs);
  end if;
  select string_agg(format('app.%I', c.relname), ', ' order by c.relname)
    into v_parents
    from pg_class c
   where c.relnamespace = 'app'::regnamespace
     and (c.relkind = 'p'
          or (c.relispartition and c.relname like '%\_default'
              and exists (select 1 from pg_inherits i join pg_class p on p.oid = i.inhparent
                           where i.inhrelid = c.oid and p.relkind = 'p'
                             and c.relname = p.relname || '_default')));
  if v_parents is not null then
    execute format('lock table %s in access exclusive mode nowait', v_parents);
  end if;

  -- 3. the partitions (as in 0006), each monthly one handed to app_retention (M4-DB-02)
  for v_parent in
    select c.relname::text from pg_class c
     where c.relnamespace = 'app'::regnamespace and c.relkind = 'p' order by c.relname
  loop
    for i in 0 .. p_months - 1 loop
      v_start := (date_trunc('month', p_from) + make_interval(months => i))::date;
      v_name  := v_parent || '_' || to_char(v_start, 'YYYY_MM');
      if to_regclass('app.' || quote_ident(v_name)) is null then
        execute format('create table app.%I partition of app.%I for values from (%L) to (%L)',
                       v_name, v_parent,
                       to_char(v_start, 'YYYY-MM-DD') || ' 00:00:00+00',
                       to_char((v_start + interval '1 month')::date, 'YYYY-MM-DD') || ' 00:00:00+00');
        execute format('alter table app.%I enable row level security', v_name);
        execute format('alter table app.%I force row level security', v_name);
        execute format('create policy tenant_isolation on app.%I using (tenant_id = %s) with check (tenant_id = %s)',
                       v_name, v_guard, v_guard);
        -- a new owner needs CREATE on the schema at the moment of the change: granted and revoked inside this
        -- transaction, so no other session ever sees it
        execute 'grant create on schema app to app_retention';
        execute format('alter table app.%I owner to app_retention', v_name);
        execute 'revoke create on schema app from app_retention';
        v_created := v_created + 1;
      end if;
    end loop;
    v_name := v_parent || '_default';
    if to_regclass('app.' || quote_ident(v_name)) is null then
      execute format('create table app.%I partition of app.%I default', v_name, v_parent);
      execute format('alter table app.%I enable row level security', v_name);
      execute format('alter table app.%I force row level security', v_name);
      execute format('create policy tenant_isolation on app.%I using (tenant_id = %s) with check (tenant_id = %s)',
                     v_name, v_guard, v_guard);
      v_created := v_created + 1;
    end if;
  end loop;
  return v_created;
end
$$;
revoke all on function app.ensure_partitions(date, integer) from public;

-- 7. the monthly partitions that exist already (CREATE on the schema only for the moment of the hand-over, as above).
do $$
declare
  r record;
begin
  grant create on schema app to app_retention;
  for r in
    select c.relname from pg_class c
      join pg_inherits i on i.inhrelid = c.oid
      join pg_class p on p.oid = i.inhparent
     where c.relnamespace = 'app'::regnamespace and c.relispartition and p.relkind = 'p'
       and c.relname ~ ('^' || p.relname || '_[0-9]{4}_[0-9]{2}$')
  loop
    execute format('alter table app.%I owner to app_retention', r.relname);
  end loop;
  revoke create on schema app from app_retention;
end
$$;
