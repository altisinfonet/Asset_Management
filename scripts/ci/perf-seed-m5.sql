-- The M5 part of the performance data set (M5-QA-01, AUDIT B.76), run by scripts/ci/perf-seed.sh once per demo
-- tenant after the PERF-* assets exist. psql variables: tenant (uuid), licenses (per tenant), audit (audit rows per
-- tenant), history (asset history rows per tenant), deliveries (webhook deliveries of one endpoint; 0 = none).
-- Run as the Postgres superuser (no RLS), every row carries its tenant_id. Idempotent: a second run adds nothing
-- (each block checks its own marker first). Dates are spread over the last 12 months so the monthly partitions,
-- the Reports overview and the audit log filters see a year of activity.

select set_config('app.tenant_id', :'tenant', false) as _ \gset

-- Monthly partitions for the past year, created as the owner like the rotation job does (the migrations only make
-- the current month onwards); without them the old rows would land in the default partition.
-- Rows already in a default partition (the demo seed's back-dated history) move into their month.
create temp table _pd_audit as select * from app.audit_log_default;
create temp table _pd_hist as select * from app.asset_history_default;
create temp table _pd_hook as select * from app.webhook_delivery_default;
delete from app.audit_log_default;
delete from app.asset_history_default;
delete from app.webhook_delivery_default;
set role app_owner;
select app.ensure_partitions((current_date - interval '13 months')::date, 14) as partitions_created \gset
reset role;
insert into app.audit_log select * from _pd_audit;
insert into app.asset_history select * from _pd_hist;
insert into app.webhook_delivery select * from _pd_hook;
drop table _pd_audit, _pd_hist, _pd_hook;

-- 1. The PERF assets get a place (the tenant's own locations), so location reports and scoped reads have spread.
update app.asset a
   set location_id = l.ids[1 + (substr(a.asset_tag, 6)::int % cardinality(l.ids))]
  from (select array_agg(id order by id) as ids from app.location
         where tenant_id = :'tenant'::uuid and archived_at is null) l
 where a.tenant_id = :'tenant'::uuid and a.asset_tag like 'PERF-%' and a.location_id is null
   and cardinality(l.ids) > 0;

-- 2. 3,000 people (500 archived), spread over the year.
insert into app.person (id, tenant_id, company_id, display_name, first_name, last_name, email, kind, location_id,
                        created_at, archived_at)
select gen_random_uuid(), :'tenant'::uuid,
       (select id from app.company where tenant_id = :'tenant'::uuid and is_default limit 1),
       'Perf Person ' || lpad(g::text, 4, '0'), 'Perf', 'Person ' || g, 'perf.person' || g || '@perf.example',
       'employee', (select id from app.location where tenant_id = :'tenant'::uuid and archived_at is null
                     order by id offset (g % 10) limit 1),
       now() - ((g % 400) || ' days')::interval,
       case when g % 6 = 0 then now() - ((g % 200) || ' days')::interval end
  from generate_series(1, 3000) g
 where not exists (select 1 from app.person where tenant_id = :'tenant'::uuid and display_name like 'Perf Person %');

-- 3. 10,000 open check-outs (half overdue) and 20,000 returned ones of PERF assets, to active perf people.
insert into app.assignment (id, tenant_id, asset_id, person_id, checked_out_at, expected_return)
select gen_random_uuid(), :'tenant'::uuid, a.id, p.id, now() - ((a.rn % 400) || ' days')::interval,
       current_date + (a.rn % 30)::int - 15
  from (select id, row_number() over (order by asset_tag) as rn from app.asset
         where tenant_id = :'tenant'::uuid and asset_tag like 'PERF-%' and archived_at is null
         order by asset_tag limit 10000) a
  join (select id, row_number() over (order by display_name) - 1 as k from app.person
         where tenant_id = :'tenant'::uuid and display_name like 'Perf Person %' and archived_at is null) p
    on p.k = a.rn % 2500
 where not exists (select 1 from app.assignment x join app.asset y on y.id = x.asset_id
                    where x.tenant_id = :'tenant'::uuid and y.asset_tag like 'PERF-%');
insert into app.assignment (id, tenant_id, asset_id, person_id, checked_out_at, expected_return, checked_in_at,
                            quantity_returned)
select gen_random_uuid(), :'tenant'::uuid, a.id, p.id, now() - ((a.rn % 380 + 20) || ' days')::interval,
       (now() - ((a.rn % 380 + 20) || ' days')::interval)::date + 7,
       now() - ((a.rn % 380 + 20) || ' days')::interval + ((a.rn % 15) || ' days')::interval, 1
  from (select id, row_number() over (order by asset_tag desc) as rn from app.asset
         where tenant_id = :'tenant'::uuid and asset_tag like 'PERF-%'
         order by asset_tag desc limit 20000) a
  join (select id, row_number() over (order by display_name) - 1 as k from app.person
         where tenant_id = :'tenant'::uuid and display_name like 'Perf Person %') p on p.k = a.rn % 3000
 where (select count(*) from app.assignment x where x.tenant_id = :'tenant'::uuid and x.checked_in_at is not null)
       < 20000;

-- 4. 5,000 repairs in two currencies, reported over the year.
insert into app.maintenance_record (id, tenant_id, asset_id, title, status, reported_at, completed_at, cost_minor,
                                    currency)
select gen_random_uuid(), :'tenant'::uuid, a.id, 'Perf repair', case when a.rn % 5 = 0 then 'open' else 'completed' end,
       now() - ((a.rn % 365) || ' days')::interval,
       case when a.rn % 5 = 0 then null else now() - ((a.rn % 365) || ' days')::interval + interval '2 days' end,
       1000 + a.rn * 3, case when a.rn % 2 = 0 then 'EUR' else 'USD' end
  from (select id, row_number() over (order by serial) as rn from app.asset
         where tenant_id = :'tenant'::uuid and asset_tag like 'PERF-%' order by serial limit 5000) a
 where not exists (select 1 from app.maintenance_record where tenant_id = :'tenant'::uuid and title = 'Perf repair');

-- 5. Licences: :licenses per tenant, 12 seats each (every 10th later lowered to 9: over-assigned), 8 seats held by
--    people and 2 by PERF assets (10 active seats each), and every 3rd licence 3 freed seats of the year.
insert into app.license (id, tenant_id, company_id, name, seats, expiration_date, purchase_date, purchase_cost_minor,
                         currency, order_number, created_at)
select gen_random_uuid(), :'tenant'::uuid,
       (select id from app.company where tenant_id = :'tenant'::uuid and is_default limit 1),
       'PERF licence ' || lpad(g::text, 5, '0'), 12,
       case when g % 3 = 0 then null else current_date + (g % 400) - 30 end,
       current_date - (g % 700), 10000 + g, case when g % 4 = 0 then 'EUR' else 'USD' end, 'LPO-' || (g % 300),
       now() - ((g % 400) || ' days')::interval
  from generate_series(1, :licenses::int) g
 where not exists (select 1 from app.license where tenant_id = :'tenant'::uuid and name like 'PERF licence %');

insert into app.license_seat (id, tenant_id, license_id, person_id, assigned_at)
select gen_random_uuid(), :'tenant'::uuid, l.id, p.id, now() - (((l.n + p.k) % 400) || ' days')::interval
  from (select id, row_number() over (order by name) as n from app.license
         where tenant_id = :'tenant'::uuid and name like 'PERF licence %') l
  join (select id, row_number() over (order by display_name) - 1 as k from app.person
         where tenant_id = :'tenant'::uuid and display_name like 'Perf Person %' and archived_at is null) p
    on p.k between (l.n * 8) % 2400 and (l.n * 8) % 2400 + 7
 where not exists (select 1 from app.license_seat s join app.license x on x.id = s.license_id
                    where s.tenant_id = :'tenant'::uuid and x.name like 'PERF licence %');

insert into app.license_seat (id, tenant_id, license_id, asset_id, assigned_at)
select gen_random_uuid(), :'tenant'::uuid, l.id, a.id, now() - ((l.n % 400) || ' days')::interval
  from (select id, row_number() over (order by name) as n from app.license
         where tenant_id = :'tenant'::uuid and name like 'PERF licence %') l
  join (select id, row_number() over (order by asset_tag) - 1 as k from app.asset
         where tenant_id = :'tenant'::uuid and asset_tag like 'PERF-%' and archived_at is null) a
    on a.k in ((l.n * 2) % 40000, (l.n * 2) % 40000 + 1)
 where not exists (select 1 from app.license_seat s join app.license x on x.id = s.license_id
                    where s.tenant_id = :'tenant'::uuid and s.asset_id is not null and x.name like 'PERF licence %');

insert into app.license_seat (id, tenant_id, license_id, person_id, assigned_at, unassigned_at)
select gen_random_uuid(), :'tenant'::uuid, l.id, p.id, now() - (((l.n + p.k) % 400 + 30) || ' days')::interval,
       now() - (((l.n + p.k) % 400) || ' days')::interval
  from (select id, row_number() over (order by name) as n from app.license
         where tenant_id = :'tenant'::uuid and name like 'PERF licence %') l
  join (select id, row_number() over (order by display_name) - 1 as k from app.person
         where tenant_id = :'tenant'::uuid and display_name like 'Perf Person %') p
    on p.k between (l.n * 3) % 2997 and (l.n * 3) % 2997 + 2
 where l.n % 3 = 0
   and not exists (select 1 from app.license_seat s join app.license x on x.id = s.license_id
                    where s.tenant_id = :'tenant'::uuid and x.name like 'PERF licence %'
                      and s.unassigned_at is not null);

update app.license set seats = 9
 where tenant_id = :'tenant'::uuid and name like 'PERF licence %' and name ~ '0$' and seats = 12;

-- 6. Asset history: :history rows over the year on PERF assets.
insert into app.asset_history (id, tenant_id, asset_id, at, event_type, actor_type, summary, payload, request_id)
select gen_random_uuid(), :'tenant'::uuid, a.id, now() - ((g % 365) || ' days')::interval - ((g % 86400) || ' seconds')::interval,
       (array['updated','status_changed','location_changed','checked_out','checked_in','label_printed'])[1 + g % 6],
       'user', 'Perf change ' || g, jsonb_build_object('field', 'notes', 'n', g), 'req-h-' || g
  from generate_series(1, :history::int) g
  join (select id, row_number() over (order by asset_tag) - 1 as k from app.asset
         where tenant_id = :'tenant'::uuid and asset_tag like 'PERF-%') a on a.k = g % 50000
 where not exists (select 1 from app.asset_history where tenant_id = :'tenant'::uuid and request_id like 'req-h-%');

-- 7. Audit log: :audit rows over the year. 85 % people, 10 % the system, 5 % API keys; 45 actions over 15 kinds of
--    record (assets, people and licences point at real rows so the names resolve), a small redacted-style diff.
insert into app.audit_log (id, tenant_id, at, actor_type, actor_user_id, actor_ref, action, entity_type, entity_id,
                           diff, ip, user_agent, request_id)
select gen_random_uuid(), :'tenant'::uuid,
       now() - ((g % 365) || ' days')::interval - ((g * 7 % 86400) || ' seconds')::interval,
       case when g % 20 = 0 then 'api_key' when g % 10 = 1 then 'system' else 'user' end,
       case when g % 20 = 0 or g % 10 = 1 then null else u.ids[1 + g % cardinality(u.ids)] end,
       case when g % 20 = 0 then '00000000-0000-4000-8000-000000000001'::uuid end,
       e.entity || '.' || (array['created','updated','archived'])[1 + (g / 15) % 3],
       e.entity,
       case e.entity when 'asset' then ast.ids[1 + g % cardinality(ast.ids)]
                     when 'person' then ppl.ids[1 + g % cardinality(ppl.ids)]
                     when 'license' then lic.ids[1 + g % cardinality(lic.ids)]
                     else gen_random_uuid() end,
       jsonb_build_object('before', jsonb_build_object('notes', 'old ' || g), 'after', jsonb_build_object('notes', 'new ' || g)),
       ('10.0.' || (g % 250) || '.' || (g % 200 + 1))::inet, 'Mozilla/5.0 (perf)', 'req-a-' || g
  from generate_series(1, :audit::int) g
  cross join (select array_agg(id order by id) as ids from app.user_account where tenant_id = :'tenant'::uuid) u
  cross join (select array_agg(id) as ids from (select id from app.asset where tenant_id = :'tenant'::uuid
                                                  and asset_tag like 'PERF-%' order by asset_tag limit 20000) x) ast
  cross join (select array_agg(id) as ids from app.person where tenant_id = :'tenant'::uuid) ppl
  cross join (select array_agg(id) as ids from app.license where tenant_id = :'tenant'::uuid) lic
  join (select entity, row_number() over () - 1 as k
          from unnest(array['asset','asset','asset','asset','asset','person','person','license','license_seat',
                            'assignment','location','user','maintenance_record','stocktake','consumable','accessory',
                            'webhook_endpoint','api_key','export']) entity) e
    on e.k = g % 19
 where not exists (select 1 from app.audit_log where tenant_id = :'tenant'::uuid and request_id like 'req-a-%');

-- 8. Webhook delivery log: one endpoint with :deliveries deliveries over 90 days (nothing pending, so the worker's
--    sweep never sends anything: 94 % succeeded, 5 % dead after retries, 1 % cancelled).
insert into app.webhook_endpoint (id, tenant_id, url, description, events, secret, key_id)
select gen_random_uuid(), :'tenant'::uuid, 'https://hooks.perf.invalid/at', 'PERF endpoint',
       array['asset.created', 'asset.updated', 'asset.checked_out', 'asset.checked_in'], decode(md5(random()::text) || md5(random()::text), 'hex'), 'perf-k1'
 where :deliveries::int > 0
   and not exists (select 1 from app.webhook_endpoint where tenant_id = :'tenant'::uuid and description = 'PERF endpoint');

insert into app.webhook_delivery (id, tenant_id, endpoint_id, event_id, event_type, body, status, attempt_count,
                                  last_attempt_at, response_status, latency_ms, error, attempts, created_at, updated_at)
select gen_random_uuid(), :'tenant'::uuid, w.id, gen_random_uuid(),
       (array['asset.created', 'asset.updated', 'asset.checked_out', 'asset.checked_in'])[1 + g % 4],
       '{"id":"' || gen_random_uuid() || '","type":"asset.updated","data":{"asset_tag":"PERF-' || lpad((g % 50000)::text, 6, '0')
         || '","name":"ThinkPad device ' || g || '","changes":["notes"]},"occurred_at":"2026-12-01T00:00:00Z"}',
       case when g % 100 = 0 then 'cancelled' when g % 20 = 0 then 'dead' else 'succeeded' end,
       case when g % 20 = 0 then 8 else 1 end,
       now() - ((g % 90) || ' days')::interval - ((g % 86400) || ' seconds')::interval + interval '1 second',
       case when g % 20 = 0 then 503 else 200 end, 40 + g % 300,
       case when g % 20 = 0 then 'HTTP 503' end,
       jsonb_build_array(jsonb_build_object('at', now(), 'status', case when g % 20 = 0 then 503 else 200 end,
                                            'latency_ms', 40 + g % 300)),
       now() - ((g % 90) || ' days')::interval - ((g % 86400) || ' seconds')::interval,
       now() - ((g % 90) || ' days')::interval - ((g % 86400) || ' seconds')::interval
  from generate_series(1, :deliveries::int) g
  cross join (select id from app.webhook_endpoint where tenant_id = :'tenant'::uuid and description = 'PERF endpoint') w
 where not exists (select 1 from app.webhook_delivery where tenant_id = :'tenant'::uuid and endpoint_id = w.id);
