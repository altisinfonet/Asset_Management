# Backup failed

**You notice:** `WalArchivingStalled` or `WalArchiveFailing` (continuous archiving, the RPO), `BackupTooOld` or
`BackupRunFailed` (the nightly full backup), `LogicalDumpFailed`, `BackupMetricsMissing`, or Better Stack's backup
heartbeat was missed (it expects a ping every 24 hours, `/fail` on failure).

The set-up: [backup-and-restore.md](backup-and-restore.md) section 2. Every finished transaction is in a WAL file that
pgBackRest pushes to the R2 bucket within about a minute (`archive_timeout=60`); a full backup runs every night
(`at-backup`), and a logical dump next to it.

## 1. WAL archiving (the RPO: act now)

While archiving fails, PostgreSQL keeps every WAL file on the server (the disk fills: `DiskFillingUp` follows) and
anything written since the last archived file exists only on this server.

```bash
psql_ -c "select last_archived_wal, last_archived_time, failed_count, last_failed_wal, last_failed_time from pg_stat_archiver"
docker logs --since 30m "$DB" 2>&1 | grep -E 'archive|P00' | tail -n 20
docker exec -u postgres "$DB" pgbackrest check        # pushes a WAL file and waits for it: the full path, end to end
```

| `pgbackrest check` says (in words) | Cause | Fix |
| --- | --- | --- |
| HTTP `403`, `InvalidAccessKeyId`, `SignatureDoesNotMatch` | The R2 key was revoked, rotated or lost its permission | A new R2 API token for the backup bucket only (Object Read and Write); set `BACKUP_S3_KEY` / `_SECRET` on the database service and restart it |
| unable to get address, connection timed out | Network or DNS to `<account>.r2.cloudflarestorage.com` | `docker exec "$DB" curl -sI https://<account>.r2.cloudflarestorage.com`; Cloudflare's status page |
| unable to load info file, stanza does not exist | Wrong bucket or path, or a new cluster without its stanza | Check `PGBACKREST_REPO1_S3_BUCKET` / `_PATH`; on a new cluster run `at-stanza-init` |
| system-id does not match | The data directory belongs to another cluster than the stanza: the database resource was deleted and made again (a new resource id, a new empty volume), not redeployed | Stop: a rebuilt server must not archive into another cluster's stanza (a restore keeps the id and is fine). Ask the founder. When the old cluster is gone for good and its backups are not wanted (founder's decision), section 1a |
| queue size exceeded, no space left on device | The spool or disk filled during a long outage | Free disk ([database-full-or-slow.md](database-full-or-slow.md)); pgBackRest catches up by itself |

When it works again `last_archived_time` moves within a minute and the WAL on the server shrinks after the next
checkpoint. Then take a full backup at once (`docker exec -u postgres "$DB" at-backup`): a gap in the WAL chain means
point-in-time restores only work from the next full backup on.

## 1a. A new cluster in place of a deleted one (`[051] system-id ... do not match`)

Seen on the shared test server on 2026-12-22: the database resource was deleted and created again (Coolify's **Delete**
removes the volumes by default; **Redeploy** keeps them), so a new empty cluster ran against the old stanza and every
backup and every WAL push failed from then on. pgBackRest refuses on purpose. Only when the founder has decided that the
old cluster's backups are not needed (they can never be restored onto the new cluster), delete the stanza from inside
the container (no storage console needed; only the repository path is removed, `tenants/` and the logical dumps stay):

In Coolify → Servers → the server → Terminal, one line at a time (the database resource's id is on its Coolify page):

```bash
DB=$(docker ps --format '{{.Names}}' | grep '^postgres-PUT_THE_ID_HERE')
echo "$DB"                                                       # exactly one name; stop if none or two
docker exec -u postgres "$DB" pgbackrest stop
docker exec -u postgres "$DB" pgbackrest stanza-delete --force   # the old stanza's backups and WAL, for good
docker exec -u postgres "$DB" pgbackrest start
docker exec -u postgres "$DB" at-stanza-init
docker exec -u postgres "$DB" at-backup
docker exec -u postgres "$DB" pgbackrest info                    # status: ok, one full backup
```

What each step should print:

- `stop`, `stanza-delete` and `start`: each ends with `completed successfully`.
- `at-stanza-init`: `stanza app ready: WAL archiving reaches the repository`.
- `at-backup`: `done in …s`.
- `pgbackrest info`: `status: ok` and one `full backup`.

Anything else: stop and read the error against the table above before going on.

Rehearsed against a local MinIO stand-in on 2026-12-23 (the same image and the same error) and then run on the test
server: `status: ok`, WAL archiving resumed. A new resource also has a new id: update `DATABASE_NETWORK` of the app.

## 2. The nightly backup

```bash
docker exec -u postgres "$DB" pgbackrest info                # the backups and the WAL range the repository holds
docker exec -u postgres "$DB" at-backup                      # run it now; prints each step, exit 0 = done
```

- It failed on the bucket: the table above.
- "unable to acquire lock": a backup is still running (a large database, a slow network); `pgbackrest info` shows
  it; let it finish.
- It is not scheduled any more: the host's cron entry or the platform's scheduled task (runbook section 2.4).
- `LogicalDumpFailed` only: `docker exec -u postgres "$DB" at-dump create` shows the error (disk space for the temporary
  file in `/var/lib/pgbackrest`, or the bucket). The physical backup is the first line; fix the dump the same day.
- `BackupMetricsMissing`: the metrics file is written by `at-backup` and by `at-backup-metrics` (run it every few
  minutes from cron into the textfile directory); check that the node exporter reads that directory.

## 3. Escalate

No successful full backup for 48 hours, or archiving down for more than an hour: tell the founder, and do not deploy
schema changes until a full backup has succeeded.
