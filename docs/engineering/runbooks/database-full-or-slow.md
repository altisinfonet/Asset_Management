# Database full or slow

**You notice:** `DiskFillingUp` / `DiskAlmostFull`, `DbConnectionsSaturated`, `DbPoolWaiting`, `ApiLatencyP95High`,
pages slow for everyone, PostgreSQL logs "No space left on device" or "could not extend file".

## 1. Disk

```bash
df -h                                                         # which filesystem
docker system df                                              # images, build cache, volumes
psql_ -c "select pg_size_pretty(pg_database_size('app'))"
psql_ -c "select pg_size_pretty(sum(size)) from pg_ls_waldir()"     # WAL kept on the server
psql_ -c "select * from pg_stat_archiver"                     # failed_count rising = WAL cannot leave
```

- **WAL piling up** (pg_wal large, `failed_count` rising, `WalArchivingStalled`): archiving to R2 fails, so
  PostgreSQL keeps every WAL file. Fix the archiving first ([backup-failed.md](backup-failed.md) section 1); the files
  go once they are archived. **Never delete files in pg_wal by hand.**
- **Images and build cache:** `docker image prune -a --filter "until=168h"` and `docker builder prune -f` (keep the
  image of the running release and the one before it).
- **Tables:** the biggest ones:
  `psql_ -c "select relname, pg_size_pretty(pg_total_relation_size(oid)) from pg_class where relkind in ('r','p') order by pg_total_relation_size(oid) desc limit 10"`.
  The audit log and asset history drop whole months past retention every day (`retention:run`; check the scheduler
  logs for `retention`). A single organisation growing fast: the operator console's Usage.
- **Disk truly full and PostgreSQL stopped:** grow the volume (the provider's console) before anything else, then start
  the database; it recovers from WAL by itself. If it cannot start, [backup-and-restore.md](backup-and-restore.md).

## 2. Connections

```bash
ops /status | grep -o '"connections_[a-z]*":[0-9]*'
psql_ -c "select usename, application_name, state, count(*) from pg_stat_activity group by 1,2,3 order by 4 desc"
```

- PgBouncer keeps the server connections at its pool size (16 per role in `pgbouncer.ini`); many connections from
  `app_owner` or a tool point at something connecting directly. Stop it.
- `DbPoolWaiting` with few server connections: long transactions hold the pool. Next section.

## 3. Slow queries and locks

```bash
psql_ -c "select pid, now() - xact_start as age, state, wait_event_type, left(query, 120)
          from pg_stat_activity where xact_start is not null order by age desc limit 10"
psql_ -c "select pid, pg_blocking_pids(pid), left(query, 80) from pg_stat_activity where cardinality(pg_blocking_pids(pid)) > 0"
```

- A transaction open for many minutes that blocks others: note its `application_name`, then end it with
  `psql_ -c "select pg_cancel_backend(<pid>)"` (the query) or `pg_terminate_backend(<pid>)` (the connection). The job
  that owned it is retried by pg-boss.
- A report or export of a very large organisation: expected to be slow (the job runs up to 55 minutes); the alert
  leaves out `/v1/reports`, `/v1/exports` and `/v1/data-exports`.
- Statistics after a big import: `psql_ -c "vacuum (analyze) app.asset"` (or the table named by the slow query).
- Still slow: GlitchTip and the per-route p95 (`ApiLatencyP95RouteHigh`) name the route; the performance budgets and how
  they were measured are in [ci.md](../ci.md) section 4.
