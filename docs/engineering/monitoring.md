# Monitoring, error tracking and alerts

Stories: M6-MON-01 (observability), M6-MON-02 (alerting and runbooks); AUDIT B.117. Plan decision 35: GlitchTip for
errors, Grafana Cloud (free plan) for metrics, Better Stack (free plan) for uptime, the status page and the on-call
route. Everything here works with no external account: each piece is off until its address or key is set.

## 1. Health and readiness

| Route | Port | Who calls it | Answers |
| --- | --- | --- | --- |
| `GET /healthz` | api (public) | orchestrator liveness | `200 {"status":"ok"}`, no dependency |
| `GET /readyz` | api (public) | orchestrator readiness, **Better Stack's uptime check** | `200 ready` when the database (through PgBouncer), the sign-in database and every shipped migration answer; else `503 not_ready`. A failed check shows only `"error":"unavailable"`: the driver's message (host, role) goes to the log, never to the public (B.117) |
| `GET /v1/health` | api (public) | humans, the perf budget | liveness plus a database round trip with its latency; `503 degraded` with the same generic text |
| `GET /status` | ops `:9464` (internal) | people on the server, a private check | every dependency in detail (below) |
| `GET /healthz`, `/readyz` | ops `:9464` of worker and scheduler | orchestrator | a fresh heartbeat (three missed = unhealthy); database and pg-boss up |
| `GET /metrics` | ops `:9464` of every role | Grafana Alloy | Prometheus text |
| `GET /admin/jobs/dead-letter` | ops `:9464` of the worker | people on the server | dead-lettered jobs, ids only |

The ops port is never published (compose smoke checks it). `GET /status` (api role,
`apps/api/src/health/dependency-status.ts`), cached 30 s:

- `checks.database` (through PgBouncer when `DATABASE_URL` uses port 6432), `checks.identity_db`, `checks.jobs` (pg-boss
  reachable), `checks.storage` (the bucket answers), `checks.mail` (an SMTP greeting, no mail sent): `ok`, `error` with
  the message and the latency, or `off`. `ok: false` only when the database, the sign-in database or the jobs fail;
  storage and mail failures degrade the service but do not stop it.
- `queues`: per queue, jobs due and not started, the oldest one's age, failures (no retries left) in the last hour.
- `worker_last_job_seconds`: since any worker completed a job (the scheduler queues a heartbeat per organisation every
  minute, so this stays under about a minute while workers run).
- `database`: server connections used and `max_connections`, the database size, the last WAL archived and the failed
  archive attempts (`pg_stat_archiver`).

## 2. Error tracking (GlitchTip, Sentry protocol)

A small reporter of our own (`packages/schemas/src/error-reporting.ts`, no dependency) posts events to the DSN's
envelope endpoint; GlitchTip and Sentry both accept it. No official SDK: `@sentry/node` installs its own OpenTelemetry
provider (ours is in `observability/tracing.ts`), `@sentry/react-native` is a native module that Expo Go does not have,
and both are large new dependencies. Off when the DSN is empty.

| Where | Variable | What is sent |
| --- | --- | --- |
| api, worker, scheduler, migrate | `SENTRY_DSN`, `SENTRY_ENVIRONMENT` (default `NODE_ENV`) | unexpected errors that become a 5xx (request id, method, route pattern, status, tenant id); failed jobs (queue, job id, retry, tenant id); crashes and start-up failures (then exit 1 as before) |
| web (static export) | `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT` at build time | window errors, unhandled rejections, the app's error boundary (`app/error.tsx`); the page path without query |
| phone app | `EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_SENTRY_ENVIRONMENT` at build time (EAS) | the global JS error handler (then the previous handler runs); app version and OS |

**Never sent:** a user object, IP address, request or response body, headers, cookies or query strings. Every string
that is sent (message, stack frames, tags) is scrubbed: emails become `[email]`; bearer and basic credentials, values of
`token`, `password`, `secret`, `key`, `code`, `signature`, `cookie`, `authorization`, JWT-shaped strings, long hex and
base64url runs and 13-19 digit numbers become `[redacted]`. UUIDs stay (tenant and request ids are how an event is
found in the logs). At most 30 events a minute per process; the same error is sent once a minute.

The web's Content-Security-Policy has no `connect-src` today, so the GlitchTip origin needs no change; when a
`connect-src` is added (SR-16) it must list the GlitchTip origin while the DSN is set.

## 3. Metrics

Prometheus text on `:9464/metrics` of each role (`apps/api/src/observability/metrics.ts`); every series carries
`service="assettracker"`; `tenant_id` is never a label. Grafana Alloy on the server scrapes them and remote-writes to
Grafana Cloud. Scrape jobs the alert rules expect: `assettracker-api`, `assettracker-worker`,
`assettracker-scheduler` (each `<container>:9464`), and `node` (the host's node exporter, whose textfile collector
reads the backup metrics written by `at-backup` / `at-backup-metrics` into `BACKUP_METRICS_FILE`).

| Metric | From | Meaning |
| --- | --- | --- |
| `http_requests_total{method,route,status}`, `http_request_duration_seconds{method,route,status_class}` | api | RED per route pattern |
| `jobs_processed_total{queue,result}`, `job_duration_seconds{queue}`, `jobs_queue_depth{queue,state}` | worker, scheduler | jobs |
| `outbox_events_total{result}` | worker | outbox relay outcomes |
| `db_pool_connections{state}` | every role | the process's own pool (max, total, idle, waiting) |
| `dependency_up{dependency}` | api | 1/0 per dependency of `/status` (new, B.117) |
| `jobs_oldest_ready_age_seconds{queue}`, `jobs_failed_last_hour{queue}`, `worker_last_job_completed_age_seconds` | api | queue age, failures, the worker's heartbeat (new) |
| `db_server_connections{state=used\|max}`, `db_size_bytes` | api | server saturation and size (new) |
| `db_wal_last_archived_timestamp_seconds`, `db_wal_archive_failures` | api | WAL archiving, the RPO (new) |
| `organisation_lifecycle_total{result=noticed\|purged\|failed}` | scheduler | cancelled organisations: last notices, purges, failures (ED-94) |
| `storage_cleanup_total{result=removed\|blocked}` | worker | the storage clean-up: files removed, clean-ups blocked (ED-94) |
| `pgbackrest_backup_last_completion_timestamp_seconds{type}`, `pgbackrest_backup_oldest_start_timestamp_seconds`, `pgbackrest_last_run_success`, `pgbackrest_last_dump_success`, ... | textfile | the backups ([backup-and-restore.md](runbooks/backup-and-restore.md)) |
| `node_filesystem_avail_bytes`, ... | node exporter | disk |

| `tenant_usage_requests_24h{tenant_id}`, `tenant_usage_server_errors_24h{tenant_id}` | api, opt-in | the top `USAGE_METRICS_TOP_N` organisations (section 3a) |

Tracing: OpenTelemetry, off until `OTEL_EXPORTER_OTLP_ENDPOINT` is set (Grafana Cloud's OTLP endpoint through Alloy);
`tenant_id` is a span attribute.

## 3a. Usage and errors per organisation (M6-TOPS-03, ED-96)

Per-organisation numbers do not go into Prometheus labels (an organisation per series would grow without bound).
Each process (api, worker, scheduler) counts in memory per organisation and UTC hour and adds the counts every
`USAGE_FLUSH_SECONDS` to `identity.tenant_usage_hourly` through `OPERATOR_DATABASE_URL`; the operator console's
**Usage** page reads them ([operator-console.md](operator-console.md) section 7b).

| Kept | Where | How long |
| --- | --- | --- |
| Requests, 4xx, 5xx, 429, total ms, 12 latency buckets, the 25 costliest route patterns, jobs per queue | `identity.tenant_usage_hourly` (organisation x UTC hour) | 30 days |
| The same per UTC day | `identity.tenant_usage_daily` | 13 months |
| 24 h and 7 d totals and p95 for the list | `identity.tenant_usage_summary` | recomputed every 5 minutes |

Never stored: the URL or query, IP address, user, email, user agent. Route patterns only (`GET /v1/assets/:id`).

| Variable | Default | Meaning |
| --- | --- | --- |
| `USAGE_RECORDING` | `true` | off: nothing is counted (also off without `OPERATOR_DATABASE_URL`) |
| `USAGE_FLUSH_SECONDS` | `60` (5..600) | how often each process adds its counts (a crash loses at most this much) |
| `USAGE_METRICS_TOP_N` | `0` (off, at most 50) | the api exports `tenant_usage_requests_24h` and `tenant_usage_server_errors_24h` with a `tenant_id` label for the top N organisations of the summary |

**Cardinality of the opt-in gauges:** at most N series per gauge (2N in all), reset at each refresh (at most every
60 s), so an organisation that drops out of the top N leaves no stale series; the label value is an organisation id
(a UUID), never a name. Keep N at 10 to 20; the console has the rest.

**Jobs:** `usage.summary` (scheduler, every 5 minutes) and `usage.rollup` (scheduler, hourly: daily rollup of the
last two complete days, then the retention deletes in batches of 10,000). Both log and skip when the process has no
store. A failed flush is retried at the next interval (the counts are kept, at most 20,000 organisation-hours per
process) and warned in the log at most every 5 minutes.

**Connections:** up to 2 more per process on `OPERATOR_DATABASE_URL` (opened at the first flush), and since 0.8.8 one
more per process for the operator console's Settings (ED-101).

**Overhead (measured, AUDIT B.124):** about 0.45 µs of CPU per answered request (2 million calls over 200 organisations and 40 route patterns, three runs 439 to 472 ns; under 0.4 MB of memory for 200 organisation-hours); a flush of 200 organisation-hours takes about 15 to 18 ms on PostgreSQL 18 (114 ms the first time in an hour, when the rows are inserted), the summary refresh about 17 ms.

## 4. Alerts

[monitoring/alert-rules.yml](monitoring/alert-rules.yml): 28 rules in Prometheus format (availability and the 99.9% error
budget with fast and slow burn, p95 latency overall and per route, dependencies, worker and scheduler down, worker not
processing, queue age, failed jobs, dead-lettered events, mail, payment webhooks, database connections and pool waits,
disk, WAL archiving, backup age, failed backup and dump; since ED-94 a failed organisation purge or last notice,
`organisation_lifecycle_total{result="failed"}`, and a blocked storage clean-up, `storage_cleanup_total{result="blocked"}`). Each names its runbook ([runbooks/](runbooks/README.md)).
Checked and unit-tested with promtool:

```bash
docker run --rm -v "$PWD/docs/engineering/monitoring:/rules:ro" -w /rules --entrypoint /bin/promtool \
  prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06 check rules alert-rules.yml
docker run ... test rules alert-rules.test.yml     # the same image: BackupTooOld, WalArchivingStalled, QueueBackedUp, burn rate
```

Import into Grafana Cloud with `mimirtool rules load alert-rules.yml` (or Alerting > import); critical goes to the
founder's phone (Better Stack on-call or Grafana OnCall), warning to email.

## 5. Switching it on (founder, F-22)

1. GlitchTip on Coolify (or glitchtip.com): one project each for api, web and mobile; set the three DSN variables.
2. Better Stack: an HTTP monitor on `https://<api>/readyz` (expect 200 and `"ready"`), one on the web's address, a
   heartbeat for the nightly backup (`BACKUP_HEARTBEAT_URL`, period 24 h, grace 2 h), the status page, the on-call
   route to the founder's phone.
3. Grafana Cloud: Alloy on the server with the four scrape jobs above and the textfile directory; import the rules;
   contact points as above.
