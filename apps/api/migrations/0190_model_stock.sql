-- 0190_model_stock [M2-REG-04; ED-42]: stock of serialised assets by model, a minimum per model with a
-- low-stock alert, and receiving a delivery of N units of one model.
--
-- 1. `asset_model.min_in_stock`: the optional minimum of a model's IN-STOCK units (assets of the model,
--    not archived, whose status has state type `deployable`). NULL = no minimum; 0 = tell me when none is
--    left.
-- 2. `asset_model_stock_alert`: the per-model low-stock latch, one row while the model is alerted (the
--    accessory and consumable latch is a column, `low_stock_alerted`; a model's is a row so that setting
--    or clearing it never bumps the model's `version`, which the model form sends back as `If-Match`).
-- 3. `asset_receipt` and `asset.receipt_id`: one delivery of units received together (`POST
--    /v1/asset-receipts`); the asset list and label filter `receipt_id` prints exactly those assets (the
--    ED-38 approach).
-- 4. `asset_model_stock_idx` replaces `asset_model_idx`: (tenant_id, model_id, status_id) with
--    location_id and archived_at included, so the grouped count of `GET /v1/model-stock` is an
--    index-only scan, also with the location scope (`location_id IN (...)`) of ED-26. The prefix
--    (tenant_id, model_id) still serves the `model_id` filter and the foreign-key checks.
-- 5. When anything that changes a model's in-stock count happens (an asset is created, deleted, gets
--    another model, status or archive state; a status label changes its state type; a model's minimum
--    changes), triggers queue ONE outbox event `asset_model.stock_changed` per model and transaction, but
--    only for models that have a minimum or are alerted. The outbox relay re-evaluates the model in its
--    own transaction after the change has committed (registry `ModelStockSubscriber`): it locks the
--    model row, counts, flips the latch and publishes `asset_model.low_stock` on a crossing. Counting
--    after the commit, under the model's row lock, is what makes two concurrent changes of one model
--    see each other; doing it in the writing transaction would need a lock on the model in every asset
--    write (deadlock-prone in bulk edits and imports). Triggers catch every write path (registry,
--    custody, lifecycle actions, repairs, imports, seeds) without each having to remember a call.
--    Event ids are UUIDv7 made in SQL (`app.new_event_id`), so the relay's creation order holds; this is
--    a function the trigger calls, not a column default, so ED-08 (no database-side uuidv7() default)
--    stands.
-- Migration range 0190-0199 belongs to this change.

-- 1. the minimum -------------------------------------------------------------------------------------
alter table app.asset_model
  add column min_in_stock integer check (min_in_stock is null or min_in_stock between 0 and 100000);

-- 2. the latch ---------------------------------------------------------------------------------------
create table app.asset_model_stock_alert (
  tenant_id  uuid not null references app.tenant (id),
  model_id   uuid not null,
  alerted_at timestamptz not null default now(),
  primary key (tenant_id, model_id),
  foreign key (tenant_id, model_id) references app.asset_model (tenant_id, id)
);
select app.apply_tenant_conventions('app.asset_model_stock_alert', 'select, insert, delete');

-- 3. receipts ----------------------------------------------------------------------------------------
create table app.asset_receipt (
  id          uuid primary key,
  tenant_id   uuid not null references app.tenant (id),
  model_id    uuid not null,
  location_id uuid,
  unit_count  integer not null check (unit_count between 1 and 500),
  created_at  timestamptz not null default now(),
  created_by  uuid,
  unique (tenant_id, id),
  foreign key (tenant_id, model_id)    references app.asset_model (tenant_id, id),
  foreign key (tenant_id, location_id) references app.location (tenant_id, id)
);
create index asset_receipt_created_idx on app.asset_receipt (tenant_id, created_at desc, id desc);
create index asset_receipt_model_idx on app.asset_receipt (tenant_id, model_id);
select app.apply_tenant_conventions('app.asset_receipt', 'select, insert');

alter table app.asset add column receipt_id uuid;
alter table app.asset
  add constraint asset_receipt_fk foreign key (tenant_id, receipt_id) references app.asset_receipt (tenant_id, id);
create index asset_receipt_idx on app.asset (tenant_id, receipt_id) where receipt_id is not null;

-- 4. the counts index --------------------------------------------------------------------------------
create index asset_model_stock_idx on app.asset (tenant_id, model_id, status_id)
  include (location_id, archived_at) where model_id is not null;
drop index app.asset_model_idx;

-- 5. queueing the re-evaluation ----------------------------------------------------------------------
-- A UUIDv7 (48-bit Unix milliseconds, version 7, the random rest of a v4) for rows the database writes
-- itself. PostgreSQL 18's uuidv7() is not used: the schema runs on 16, 17 and 18 (ED-08).
create function app.new_event_id() returns uuid
language sql volatile set search_path = pg_catalog as $$
  select encode(
           set_bit(set_bit(
             overlay(uuid_send(gen_random_uuid())
                     placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
                     from 1 for 6),
             52, 1), 53, 1),
           'hex')::uuid
$$;

-- Queues `asset_model.stock_changed` for the models among p_models that have a minimum or are alerted,
-- once per model and transaction (`app.model_stock_queued` is a transaction-local setting; a savepoint
-- that rolls back takes its insert and its setting back together).
create function app.queue_model_stock_check(p_tenant uuid, p_models uuid[]) returns void
language plpgsql set search_path = pg_catalog as $$
declare
  v_done  text := coalesce(current_setting('app.model_stock_queued', true), '');
  v_model uuid;
  v_added boolean := false;
begin
  if p_tenant is null or p_models is null or cardinality(p_models) = 0 then
    return;
  end if;
  for v_model in
    select m.id from app.asset_model m
     where m.tenant_id = p_tenant and m.id = any(p_models)
       and (m.min_in_stock is not null
            or exists (select 1 from app.asset_model_stock_alert s
                        where s.tenant_id = m.tenant_id and s.model_id = m.id))
     order by m.id
  loop
    if strpos(v_done, v_model::text) = 0 then
      insert into app.outbox_event (id, tenant_id, event_type, aggregate_type, aggregate_id, payload)
      values (app.new_event_id(), p_tenant, 'asset_model.stock_changed', 'asset_model', v_model,
              jsonb_build_object('modelId', v_model));
      v_done := v_done || v_model::text || ',';
      v_added := true;
    end if;
  end loop;
  if v_added then
    perform set_config('app.model_stock_queued', v_done, true);
  end if;
end
$$;

create function app.asset_model_stock_inserted() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  perform app.queue_model_stock_check(n.tenant_id, array_agg(distinct n.model_id))
     from new_rows n where n.model_id is not null group by n.tenant_id;
  return null;
end
$$;

create function app.asset_model_stock_deleted() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  perform app.queue_model_stock_check(o.tenant_id, array_agg(distinct o.model_id))
     from old_rows o where o.model_id is not null group by o.tenant_id;
  return null;
end
$$;

create function app.asset_model_stock_updated() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  perform app.queue_model_stock_check(new.tenant_id, array[old.model_id, new.model_id]);
  return null;
end
$$;

create function app.status_label_model_stock() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  perform app.queue_model_stock_check(new.tenant_id, array(
    select distinct a.model_id from app.asset a
     where a.tenant_id = new.tenant_id and a.status_id = new.id and a.model_id is not null));
  return null;
end
$$;

create function app.asset_model_minimum_changed() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  perform app.queue_model_stock_check(new.tenant_id, array[new.id]);
  return null;
end
$$;

create trigger asset_model_stock_ins after insert on app.asset
  referencing new table as new_rows
  for each statement execute function app.asset_model_stock_inserted();
create trigger asset_model_stock_del after delete on app.asset
  referencing old table as old_rows
  for each statement execute function app.asset_model_stock_deleted();
create trigger asset_model_stock_upd after update of model_id, status_id, archived_at on app.asset
  for each row
  when (old.model_id is distinct from new.model_id
        or old.status_id is distinct from new.status_id
        or (old.archived_at is null) <> (new.archived_at is null))
  execute function app.asset_model_stock_updated();
create trigger status_label_model_stock after update of state_type on app.status_label
  for each row when (old.state_type is distinct from new.state_type)
  execute function app.status_label_model_stock();
create trigger asset_model_minimum_changed after update of min_in_stock, archived_at on app.asset_model
  for each row
  when (old.min_in_stock is distinct from new.min_in_stock
        or (old.archived_at is null) <> (new.archived_at is null))
  execute function app.asset_model_minimum_changed();
create trigger asset_model_minimum_set after insert on app.asset_model
  for each row when (new.min_in_stock is not null)
  execute function app.asset_model_minimum_changed();

revoke all on function app.new_event_id() from public;
revoke all on function app.queue_model_stock_check(uuid, uuid[]) from public;
grant execute on function app.new_event_id() to app_user;
grant execute on function app.queue_model_stock_check(uuid, uuid[]) to app_user;
