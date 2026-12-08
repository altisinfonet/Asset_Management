-- 0420_webhooks [M5-HOOK-01..03; ED-74]: outgoing webhooks, their endpoints and the delivery log.
--
-- `app.webhook_endpoint` is an address of the organisation that receives events: the URL (http/https; the api checks
-- it against the SSRF policy of ED-71 when it is saved and again on every connection), a description, the event
-- types it subscribes to (`events`, at least one, from the catalogue of ED-74), `active` or `paused` (by an
-- administrator, `manual`, or by the system after repeated failure, `failures`). The signing secret is ENVELOPE-
-- ENCRYPTED by the api (`secret`, the SecretBox format of M1-PLAT-08 bound to the context
-- `webhook-secret:<tenant>:<endpoint>`; shown once when it is made, never stored in clear, never returned again),
-- with the id of the master key that wrapped it (`key_id`). A rotation keeps the previous secret
-- (`previous_secret`) until `previous_secret_expires_at`: during that overlap every delivery is signed with both.
-- `consecutive_failures` / `failing_since` / `last_*` are the endpoint's health, kept by the delivery job. Endpoints
-- are deleted, not archived (the secret goes with the row).
--
-- `app.webhook_delivery` is the delivery log: one row per (event, endpoint) and per replay or test, with the exact
-- body that is signed and sent (`body`, frozen when the delivery is made: retries and the log show what was sent),
-- the status (`pending` -> `succeeded`, or `retrying` -> ... -> `dead`; `cancelled` when the endpoint was paused or
-- deleted first), the attempts (`attempts`, one entry per try: time, HTTP status, latency, error), the last
-- answer (status, latency, the first 2 KB of the body) and the request headers of the last attempt. Partitioned
-- monthly on `created_at` like `audit_log` and `asset_history` (ED-09): app_user holds SELECT, INSERT and UPDATE
-- on the PARENT only, the partitions are made by `app.ensure_partitions` (FORCE RLS and the tenant policy each),
-- and the retention job drops months past WEBHOOK_DELIVERY_RETENTION_MONTHS. No foreign key to the endpoint: a
-- deleted endpoint's log stays until its months are dropped (its pending deliveries are cancelled), and a
-- partitioned table that references another would make the partition DDL lock it.
--
-- Expand-only (ED-64): two new tables and their indexes. No permission migration: `webhook:manage` is held by the
-- Administrator through `*` only (ED-74). Migration range 0420-0439 belongs to webhooks.

-- -----------------------------------------------------------------------------
-- Endpoints
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'webhook_endpoint',
  $body$
    url                         text not null check (url ~ '^https?://' and length(url) <= 2000),
    description                 text check (description is null or length(description) <= 500),
    events                      text[] not null
                                check (cardinality(events) between 1 and 50
                                       and array_position(events, null) is null),
    status                      text not null default 'active' check (status in ('active', 'paused')),
    paused_reason               text check (paused_reason is null or paused_reason in ('manual', 'failures')),
    paused_at                   timestamptz,
    secret                      bytea not null check (octet_length(secret) between 1 and 16384),
    key_id                      text not null check (length(key_id) between 1 and 64),
    previous_secret             bytea check (previous_secret is null or octet_length(previous_secret) between 1 and 16384),
    previous_key_id             text check (previous_key_id is null or length(previous_key_id) between 1 and 64),
    previous_secret_expires_at  timestamptz,
    secret_rotated_at           timestamptz,
    consecutive_failures        integer not null default 0 check (consecutive_failures >= 0),
    failing_since               timestamptz,
    last_delivery_at            timestamptz,
    last_delivery_status        text check (last_delivery_status is null
                                            or last_delivery_status in ('succeeded', 'failed')),
    last_success_at             timestamptz,
    constraint webhook_endpoint_paused check ((status = 'paused') = (paused_reason is not null)),
    constraint webhook_endpoint_previous check ((previous_secret is null) = (previous_secret_expires_at is null))
  $body$,
  'select, insert, update, delete'
);
-- the fan-out: the active endpoints of the organisation that subscribe to an event type
create index webhook_endpoint_events_idx on app.webhook_endpoint using gin (events) where status = 'active';

-- -----------------------------------------------------------------------------
-- Delivery log (partitioned monthly, ED-09)
-- -----------------------------------------------------------------------------

create table app.webhook_delivery (
  id               uuid not null,
  tenant_id        uuid not null references app.tenant (id),
  endpoint_id      uuid not null,
  event_id         uuid not null,
  -- an event type of the catalogue, or `ping` (the test event)
  event_type       text not null check ((event_type = 'ping' or event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$')
                                        and length(event_type) <= 100),
  body             text not null check (octet_length(body) <= 262144),
  status           text not null default 'pending'
                   check (status in ('pending', 'retrying', 'succeeded', 'dead', 'cancelled')),
  attempt_count    integer not null default 0 check (attempt_count between 0 and 50),
  next_attempt_at  timestamptz,
  last_attempt_at  timestamptz,
  response_status  integer check (response_status is null or response_status between 100 and 599),
  response_body    text check (response_body is null or length(response_body) <= 2048),
  latency_ms       integer check (latency_ms is null or latency_ms >= 0),
  error            text check (error is null or length(error) <= 500),
  attempts         jsonb not null default '[]'::jsonb
                   check (jsonb_typeof(attempts) = 'array' and pg_column_size(attempts) <= 65536),
  request_headers  jsonb check (request_headers is null or jsonb_typeof(request_headers) = 'object'),
  replay_of        uuid,
  requested_by     uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);
create index webhook_delivery_endpoint_idx on app.webhook_delivery (tenant_id, endpoint_id, created_at desc, id desc);
create index webhook_delivery_id_idx on app.webhook_delivery (tenant_id, id);
-- the sweep: deliveries whose next attempt is due (a lost job is queued again)
create index webhook_delivery_due_idx on app.webhook_delivery (tenant_id, next_attempt_at)
  where status in ('pending', 'retrying');
select app.apply_tenant_conventions('app.webhook_delivery', 'select, insert, update');   -- partitioned PARENT only

-- Current month plus the next 11 and the default partition (idempotent; the monthly rotation keeps it ahead).
select app.ensure_partitions(current_date, 12);
