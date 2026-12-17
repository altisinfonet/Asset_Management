# Backup and restore

Story M6-MON-03 (never cut); AUDIT B.117; plan decision 35 (PostgreSQL on the Coolify server, backups in Cloudflare
R2). Targets: **RPO 15 minutes** (at most 15 minutes of finished work lost), **RTO 4 hours** (from "the database is
gone" to customers working again). Measured in the drill (section 7): see the table there.

## 1. The method and why

**pgBackRest 2.60.1** (from the PostgreSQL project's apt repository, pinned in `docker/backup/Dockerfile` on the same
`postgres:18` image digest as the rest of the stack), with continuous WAL archiving and a nightly full backup to an
S3-compatible bucket, plus a nightly `pg_dump` as a second line.

| | pgBackRest | WAL-G |
| --- | --- | --- |
| Encryption of the repository | built in (`aes-256-cbc`, a passphrase we keep); the bucket only holds ciphertext | built in (libsodium or OpenPGP key) |
| Retention | by time (`repo1-retention-full-type=time`: 35 days, and the newest full backup older than that is kept, so the point-in-time window is never shorter) | by count or `delete retain` / `before` commands we would script |
| Checks | `check` (archives a WAL file end to end), `verify` (every file in the repository against its checksum), `info` as JSON | `wal-verify`, `backup-list` |
| Point in time | `restore --type=time`; picks the right backup by itself | `backup-fetch` + `recovery_target_time` written by us |
| Packaging | PGDG apt package matching PostgreSQL 18 | one Go binary from GitHub releases |
| HTTP to S3 | HTTPS only (R2 is HTTPS anyway; locally a throw-away CA) | HTTP or HTTPS |

Both would work. pgBackRest wins on the things that matter for one person running it: retention by time with the
PITR guarantee, `verify` of the whole repository, PITR that selects the backup, and a package from the same source as
PostgreSQL. Archiving is asynchronous (`archive-async`), compressed with zstd, block-incremental ready
(`repo1-bundle`, `repo1-block`).

What is backed up: the whole PostgreSQL cluster (every database, role, password hash, policy and grant). Not in it:
the files and photos (their own R2 bucket; turn on R2 object versioning or a lifecycle copy for them, founder task),
the master key (`MASTER_KEY_FILE`) and the backup passphrase (both in the password manager: **without the passphrase
no backup can be read; without the master key encrypted columns cannot**).

## 2. Set-up (production, once)

1. **R2:** a bucket of its own for the database (e.g. `assettracker-db-backups`), not the files bucket. An R2 API token
   for that bucket only, Object Read and Write (pgBackRest deletes expired backups itself, so it needs delete). A
   lifecycle rule that deletes objects under `logical/` after 35 days (pgBackRest never touches that prefix). Bucket
   lock only if it is longer than 35 days, or pgBackRest cannot expire.
2. **Secrets:** generate the passphrase once: `openssl rand -base64 48`; store it in the password manager next to the
   master key. Never reuse it elsewhere.
3. **The database service** uses the image of `docker/backup/Dockerfile` with **`init: true`** (required: pgBackRest's
   asynchronous archiver must not become a child of the postmaster) and the settings of
   `docker/backup/compose.backup.yml` (`x-pgbackrest-env` and the `postgres` command: `wal_level=replica`,
   `archive_mode=on`, `archive_command=pgbackrest --stanza=app archive-push %p`, `archive_timeout=60`), with
   `BACKUP_S3_ENDPOINT=<account id>.r2.cloudflarestorage.com`, `BACKUP_S3_PORT=443`, `BACKUP_S3_REGION=auto`,
   `PGBACKREST_REPO1_STORAGE_CA_FILE` **not set**, `BACKUP_S3_KEY` / `_SECRET` / `BACKUP_CIPHER_PASS` from the
   secrets. The `backup-*` services of that file are the local stand-in for R2 and are not deployed.
4. **Stanza:** `docker exec -u postgres "$DB" at-stanza-init` (creates the stanza, then `check` archives a WAL file).
5. **Nightly job** (cron on the host or the platform's scheduled task), e.g. 02:30 IST:
   `docker exec -u postgres "$DB" at-backup` — full backup, expire, logical dump, metrics, heartbeat ping
   (`BACKUP_HEARTBEAT_URL`). And every 5 minutes `docker exec -u postgres "$DB" at-backup-metrics` into the textfile
   directory (`BACKUP_METRICS_FILE`), so the alerts see fresh numbers.
6. **The first full backup** now: `docker exec -u postgres "$DB" at-backup`; then `pgbackrest info`.
7. Before the first pilot customer: run the drill (section 7) against the real bucket once.

## 3. Restore the latest state (the server or its disk is lost)

Everything finished until about a minute before the loss comes back. On the new (or repaired) server, with the same
image, settings and secrets:

```bash
# 1. stop everything that writes; the database must not run
docker stop <api> <worker> <scheduler> <pgbouncer> "$DB"
# 2. a NEW, empty data volume for the database (keep the old one until the drill-style checks pass, if it exists)
# 3. restore the files (the volume mounted at /var/lib/postgresql, the database not running)
docker run --rm -u postgres --env-file <database env> -v <new volume>:/var/lib/postgresql <backup image> at-restore
# 4. start the database: it fetches and replays the archived WAL, then opens (watch "database system is ready")
docker start "$DB"; docker logs -f "$DB"
docker exec "$DB" psql -U postgres -Atc 'select pg_is_in_recovery()'     # f = open for writes
# 5. checks, then the rest
docker run --rm <api image> migrate          # must say "no pending migrations" (same release) or apply the new ones
docker start <pgbouncer> <api> <worker> <scheduler>
curl -s https://<api>/readyz                 # ready
docker exec -u postgres "$DB" pgbackrest check   # archiving continues (a new timeline)
docker exec -u postgres "$DB" at-backup          # a fresh full backup of the new timeline
```

Then sign in as a test user, open the asset list, and post on the status page.

## 4. Restore to a point in time (bad deploy, a mass delete)

As section 3, with the moment just before the damage (UTC, from the logs, the audit log or GlitchTip):

```bash
docker run --rm -u postgres --env-file <database env> -v <new volume>:/var/lib/postgresql <backup image> \
  at-restore --time '2026-12-16 10:41:59+00'
```

pgBackRest picks the newest backup that ends before that moment and replays WAL up to it, then the server opens on a
new timeline. **Everything after the moment is gone for every organisation**: when only one organisation is affected,
use section 5 instead and leave production alone.

## 5. Give back one organisation's data

A customer asks for their data as it was at a moment (a deleted register, a wrong import). We never roll back one
organisation inside the shared database. Instead:

1. Restore that moment to a **side server** (another container and volume, never archiving into the repository:
   `at-restore --side --time '<moment>'`; its `max_connections` must not be lower than production's, 300). Locally:
   `docker compose ... --profile side run --rm postgres-side-restore --time '<moment>'` then
   `up -d postgres-side`.
2. Export that organisation's full data from it with the api image:
   `docker run --rm -e DATABASE_URL=postgres://app_user:<password>@<side server>:5432/app <storage env> <api image> \`
   `sh -c 'node dist/cli/main.js tenant:export --slug <slug> --out /tmp/<slug>.zip >&2 && cat /tmp/<slug>.zip' > <slug>.zip`.
   It writes the same archive as Settings > Data export (CSV and JSON of every entity, the files, a README), read in
   one transaction of the runtime role under that organisation's row-level security, so no other organisation's row
   can be in it; it writes nothing to the database. Files deleted from storage since are listed in the manifest as
   missing.
3. Send the archive to the organisation's administrator through a time-limited link; they re-import what they need
   with the importers (the `import/` CSVs fit the import wizard). Record the request in the operator audit (a support
   request note).
4. Delete the side server and its volume (`docker compose ... --profile side rm -sf postgres-side`, remove the volume)
   and the local archive.

## 6. The logical dump (second line)

`at-backup` also uploads `logical/app-<time>.dump.enc` (pg_dump custom format, AES-256 with the same passphrase).
Use it if the pgBackRest repository is unreadable:

```bash
docker exec -u postgres "$DB" at-dump list
docker exec -u postgres "$DB" at-dump fetch logical/app-20261216T210000Z.dump.enc /var/lib/pgbackrest/app.dump
docker exec -u postgres "$DB" createdb restored && docker exec -u postgres "$DB" pg_restore -d restored /var/lib/pgbackrest/app.dump
```

Roles are not in a pg_dump: on a new server run `docker/postgres/init/01-roles.sql` with the real passwords first.

## 7. The timed drill

`scripts/backup/restore-drill.sh` does all of the above on a throw-away stack (compose project `atops`, ports
41000-41009, a MinIO over HTTPS standing in for R2, secrets generated per run) and fails on the first difference:

1. seed the demo organisations and the performance dataset; stanza; full backup 1; more data; moment **T1** and a
   snapshot of every table (row count and an order-independent checksum of all rows) in every schema; full backup 2;
   more data; snapshot S2; time how long the last commit takes to reach the bucket without a forced WAL switch; the
   logical dump; the bucket's objects (backup.info, a WAL file, the dump) start with OpenSSL's `Salted__`, never
   plain data;
2. **latest:** delete the database container and volume, restore into a new one, every table equal to S2; roles,
   memberships, RLS flags, policies and grants equal; `migrate` reports no pending migrations; the api becomes ready,
   the demo viewer signs in and lists assets; `pgbackrest check` on the restored server;
3. **point in time T1:** again into a new volume, every table equal to the T1 snapshot (backup 1 picked by itself);
4. **one organisation:** T1 to a side server (`archive_mode` off checked), `tenant:export --slug acme`: the archive's
   asset rows equal Acme's count at T1 and no Globex id appears anywhere in it;
5. **logical dump:** fetched, decrypted, restored into a scratch database, every table equal to S2;
6. `pgbackrest verify`, `info`, an expire dry run (the older full backup would go: the key may delete), the backup
   metrics.

Run it: `scripts/backup/restore-drill.sh` (Git Bash or Linux; Docker; about 5 minutes with the default 5,000 assets
per organisation; `DRILL_ASSETS=50000` for the full dataset). The report is in `$DRILL_OUT/drill-report.md`.

**Measured 2026-12-17** (Windows workstation, Docker Desktop, MinIO on the same machine; the demo organisations with
5,000 performance assets each plus the M5 dataset, then 1,500 more in Acme (6,016 at the end); database 119 MB; 119
tables compared; result PASS):

| Step                                                                        | Seconds | Against          |
| --------------------------------------------------------------------------- | ------: | ---------------- |
| Stanza create and check                                                     |     0.7 |                  |
| Full backup 1 (119 MB)                                                      |     6.1 |                  |
| Full backup 2 (block-level, little changed)                                 |     2.3 |                  |
| Last commit to its WAL in the bucket, no forced switch                      |    48.5 | RPO 15 min       |
| Logical dump (encrypted, uploaded)                                          |     1.4 |                  |
| Restore latest: files from the bucket                                       |    13.2 |                  |
| Restore latest: WAL replay until ready                                      |     7.9 |                  |
| Disaster to the first signed-in api request (restore, migrate check, api)   |    34.0 | RTO 4 h          |
| Point-in-time restore to T1 (files, replay, promote)                        |    21.4 |                  |
| One organisation: side server at T1 plus `tenant:export` (5,710 asset rows) |    33.6 |                  |
| Logical dump fetched, decrypted, restored                                   |    12.6 |                  |
| `pgbackrest verify`                                                         |     2.7 |                  |

The data lost in a disaster is at most `archive_timeout` (60 s) plus the upload, so under 2 minutes; the 48.5 s
above is one sample of it.

On a real server the restore time grows with the database size and R2's bandwidth (a restore reads the newest full
backup plus the WAL since it): at 1 GB expect a few minutes, at 50 GB about half an hour; the WAL replay is bounded by
one day of changes because a full backup runs every night. Both stay far inside the 4-hour RTO; re-measure in every
quarterly drill and against the real bucket.

## 8. Quarterly drill checklist

Every quarter (January, April, July, October) and before the first pilot customer. Record the result in
`docs/AUDIT.md` (a line under B.117 or a new entry) with the timings.

- [ ] `pgbackrest info` on production: a full backup from last night; the oldest backup at least 35 days back (once
      the service is that old); `at-backup-metrics` fresh in Grafana; the Better Stack heartbeat green.
- [ ] `docker exec -u postgres "$DB" pgbackrest verify` on production: no errors.
- [ ] Run `scripts/backup/restore-drill.sh` on the current `main`: PASS; note the timings.
- [ ] Restore **production's** latest backup to a side server (section 5 step 1, `--side`, no `--time`), then:
      row counts of the largest tables against production (`select count(*) from app.asset` ...), `migrate` says no
      pending migrations, the api image against it answers `/readyz` ready. Time it: that is the real RTO.
- [ ] Restore one point in time of production to the side server and export one test organisation with
      `tenant:export`; open the archive.
- [ ] Fetch and restore last night's logical dump into a scratch database.
- [ ] The passphrase and the master key in the password manager open the backups (the restores above prove it).
- [ ] Delete the side server, its volume and every downloaded archive or dump.
- [ ] Anything slower than last time or failing: an AUDIT section C item.
