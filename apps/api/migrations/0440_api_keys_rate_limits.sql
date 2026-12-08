-- 0440_api_keys_rate_limits [M5-API-01, M5-API-02; ED-75]: API key screens and per-organisation rate limits.
--
-- API keys (`app.api_key`, migration 0003; lookup `identity.api_key_lookup`, 0007) need nothing new: the list
-- reads the owner (`created_by`) from `app.user_account`, and the status (active, expired, revoked, disabled) is
-- worked out on read.
--
-- Rate limits (ED-75). There is no Redis in the stack (the backlog names it); the counters live in PostgreSQL on
-- the sign-in pool, like `identity.auth_throttle` (ED-68), so every api instance behind a load balancer counts in
-- the same place:
--
--  - `identity.api_request_window`: one row per organisation and minute (`window_start`, a fixed one-minute
--    window), `hits` incremented by one statement per counted request (insert ... on conflict do update ...
--    returning). UNLOGGED: no WAL for a counter that is worth nothing after a crash (a crash empties it, which only
--    gives every organisation a fresh minute). No foreign key (a counter row may outlive a purged organisation by a
--    minute; the purge deletes it anyway). Old windows are deleted by the api now and then.
--  - `identity.tenant_api_limit`: the per-organisation override of the default (RATE_LIMIT_PER_MINUTE), set by our
--    staff with `cli tenant:api-limit` (owner role); `requests_per_minute` null = no limit. Read by the api
--    (cached for a short while per instance), deleted with the organisation.
--
-- Both are non-tenant tables (they are read before any tenant transaction opens, like the directory) and belong to
-- the sign-in role `app_identity` (ED-61); `app_user` has no grant. Expand-only (ED-64): two new tables.
-- Migration range 0440-0459 belongs to API keys and rate limits.

-- -----------------------------------------------------------------------------
-- Rate limit counters
-- -----------------------------------------------------------------------------
create unlogged table identity.api_request_window (
  tenant_id    uuid not null,
  window_start timestamptz not null,
  hits         integer not null default 0 check (hits >= 0),
  primary key (tenant_id, window_start)
);
create index api_request_window_start_idx on identity.api_request_window (window_start);
comment on table identity.api_request_window is
  'non-tenant: per-organisation request counter of the API rate limit (one row per organisation and minute), counted before the tenant transaction opens (ED-75)';

create table identity.tenant_api_limit (
  tenant_id           uuid primary key references identity.tenant_directory (tenant_id) on delete cascade,
  requests_per_minute integer check (requests_per_minute between 1 and 1000000),
  note                text check (note is null or length(note) <= 500),
  updated_at          timestamptz not null default now(),
  updated_by          text
);
comment on table identity.tenant_api_limit is
  'non-tenant: per-organisation override of the API rate limit (requests per minute, null = unlimited), set by staff with the CLI and read before the tenant is known (ED-75)';
comment on column identity.tenant_api_limit.requests_per_minute is
  'Requests per minute for the whole organisation (every API key together); null = no limit. No row = RATE_LIMIT_PER_MINUTE.';

-- The sign-in role counts and reads the override; the retention role deletes both with the organisation (ED-62).
grant select, insert, update, delete on identity.api_request_window to app_identity;
grant select                         on identity.tenant_api_limit   to app_identity;
grant select, delete on identity.api_request_window, identity.tenant_api_limit to app_retention;
