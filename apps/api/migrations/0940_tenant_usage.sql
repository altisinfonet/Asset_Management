-- 0940_tenant_usage [M6-TOPS-03 "per-tenant usage and error views"; ED-96, AUDIT B.124]: how much each organisation
-- uses the service and how many errors it gets, for the operator console (Usage), without reading logs and without
-- personal data. Three control-plane tables:
--
--   identity.tenant_usage_hourly    one row per organisation and UTC hour: requests, 4xx and 5xx answers, 429 answers,
--                                   the total duration and a latency histogram (fixed buckets, so the p95 of any
--                                   period is the merge of its rows), the route patterns with the most time
--                                   (`{"GET /v1/assets/:id": {"n", "e4", "e5", "ms"}}`, at most 25, the rest summed as
--                                   `(other)`), the jobs per queue (`{"import.analyze": {"ok", "failed", "skipped",
--                                   "ms"}}`). Kept 30 days.
--   identity.tenant_usage_daily     the same per organisation and UTC day, rolled up from the hours once a day. Kept
--                                   13 months.
--   identity.tenant_usage_summary   per organisation: the last 24 hours and the last 7 days (requests, errors, 429s,
--                                   p95), recomputed every 5 minutes; what the organisation list sorts and filters on.
--
-- NO PERSONAL DATA: organisation ids, hours, counts, durations, route PATTERNS (never a URL with an id or a query
-- string) and queue names. No IP address, user, email, URL, body or header.
--
-- Written cheaply: each api, worker and scheduler process counts in memory and adds its counts to the stored hour
-- once a minute (one transaction, the rows locked in key order), so the request path never writes to Postgres and
-- several processes add to the same rows. The 5-minute summary, the daily roll-up and the retention are system jobs
-- of the scheduler (`usage.summary`, `usage.rollup`).
--
-- Who touches them (the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_operator` SELECT, INSERT, UPDATE, DELETE: the console reads them; the processes write their counts and the
--     scheduler's jobs roll up and delete through the operator role's pool (`OPERATOR_DATABASE_URL`). Recording is off
--     on a server without the console. The runtime role `app_user` never writes a control-plane row (ED-61), and the
--     worker has no sign-in pool, so the console's role is the one control-plane role every process may hold;
--   - `app_retention` SELECT, DELETE: deleted with the organisation (ED-62);
--   - no tenant role reads them.
-- No foreign key to the directory: a process may still flush a minute of an organisation that was just purged (like
-- `identity.api_request_window`). Not partitioned: at most 720 hourly rows per active organisation, deleted by an
-- indexed range (ED-96 says when to partition).
--
-- Expand-only (ED-64): three new tables, their indexes and grants. Migration range 0940-0959 belongs to this change.

create table identity.tenant_usage_hourly (
  tenant_id        uuid not null,
  hour             timestamptz not null check (date_trunc('hour', hour at time zone 'UTC') = hour at time zone 'UTC'),
  requests         integer not null default 0 check (requests >= 0),
  errors_4xx       integer not null default 0 check (errors_4xx >= 0),
  errors_5xx       integer not null default 0 check (errors_5xx >= 0),
  throttled        integer not null default 0 check (throttled >= 0),
  duration_ms      bigint not null default 0 check (duration_ms >= 0),
  latency_buckets  integer[] not null default '{0,0,0,0,0,0,0,0,0,0,0,0}' check (cardinality(latency_buckets) = 12),
  routes           jsonb not null default '{}'::jsonb check (jsonb_typeof(routes) = 'object'),
  jobs             jsonb not null default '{}'::jsonb check (jsonb_typeof(jobs) = 'object'),
  updated_at       timestamptz not null default now(),
  primary key (tenant_id, hour)
);
create index tenant_usage_hourly_hour_idx on identity.tenant_usage_hourly (hour);
comment on table identity.tenant_usage_hourly is
  'non-tenant: per-organisation usage of one UTC hour (requests, 4xx/5xx/429 answers, latency histogram, top route patterns, jobs per queue); no personal data; kept 30 days (ED-96)';
comment on column identity.tenant_usage_hourly.latency_buckets is
  'Requests per latency bucket, upper bounds 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000 ms and above (ED-96).';

create table identity.tenant_usage_daily (
  tenant_id        uuid not null,
  day              date not null,
  requests         integer not null default 0 check (requests >= 0),
  errors_4xx       integer not null default 0 check (errors_4xx >= 0),
  errors_5xx       integer not null default 0 check (errors_5xx >= 0),
  throttled        integer not null default 0 check (throttled >= 0),
  duration_ms      bigint not null default 0 check (duration_ms >= 0),
  latency_buckets  integer[] not null default '{0,0,0,0,0,0,0,0,0,0,0,0}' check (cardinality(latency_buckets) = 12),
  routes           jsonb not null default '{}'::jsonb check (jsonb_typeof(routes) = 'object'),
  jobs             jsonb not null default '{}'::jsonb check (jsonb_typeof(jobs) = 'object'),
  updated_at       timestamptz not null default now(),
  primary key (tenant_id, day)
);
create index tenant_usage_daily_day_idx on identity.tenant_usage_daily (day);
comment on table identity.tenant_usage_daily is
  'non-tenant: per-organisation usage of one UTC day, rolled up from the hourly rows; no personal data; kept 13 months (ED-96)';

create table identity.tenant_usage_summary (
  tenant_id        uuid primary key,
  requests_24h     integer not null default 0 check (requests_24h >= 0),
  errors_4xx_24h   integer not null default 0 check (errors_4xx_24h >= 0),
  errors_5xx_24h   integer not null default 0 check (errors_5xx_24h >= 0),
  throttled_24h    integer not null default 0 check (throttled_24h >= 0),
  p95_ms_24h       integer check (p95_ms_24h is null or p95_ms_24h >= 0),
  requests_7d      integer not null default 0 check (requests_7d >= 0),
  errors_4xx_7d    integer not null default 0 check (errors_4xx_7d >= 0),
  errors_5xx_7d    integer not null default 0 check (errors_5xx_7d >= 0),
  throttled_7d     integer not null default 0 check (throttled_7d >= 0),
  p95_ms_7d        integer check (p95_ms_7d is null or p95_ms_7d >= 0),
  refreshed_at     timestamptz not null default now()
);
comment on table identity.tenant_usage_summary is
  'non-tenant: per-organisation usage of the last 24 hours and 7 days (requests, errors, 429s, p95), recomputed every 5 minutes from the hourly rows; the operator console sorts and filters on it (ED-96)';

-- Grants: explicit, per table.
grant select, insert, update, delete
  on identity.tenant_usage_hourly, identity.tenant_usage_daily, identity.tenant_usage_summary to app_operator;
grant select, delete
  on identity.tenant_usage_hourly, identity.tenant_usage_daily, identity.tenant_usage_summary to app_retention;
