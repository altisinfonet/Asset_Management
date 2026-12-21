# Backup and restore

Story M6-MON-03 (never cut); AUDIT B.117 and B.128; plan decision 35 (PostgreSQL on the Coolify server, backups in
Cloudflare R2; confirmed by the founder 2026-12-18). The database is the Coolify resource of
[`deploy/coolify/database.yml`](../../../deploy/coolify/database.yml) (ED-97); its set-up is
[deploy-coolify.md](deploy-coolify.md) section 5. Targets: **RPO 15 minutes** (at most 15 minutes of finished work lost), **RTO 4 hours** (from "the database is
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
the files and photos (the folder `tenants/` of the same R2 bucket; **they have no second copy yet**: R2 has no object
versioning, so a copy to another provider is a founder task),
the master key (`MASTER_KEY_FILE`) and the backup passphrase (both in the password manager: **without the passphrase
no backup can be read; without the master key encrypted columns cannot**).

**If the files were moved to another bucket** (released in 0.8.9; ED-102): the backups did not move, so the old bucket
must stay. A database restored from before the move points to the old storage: [move-files.md](move-files.md) section 9.

## 2. Set-up (production, once)

1. **R2:** the one bucket `axemtra` (founder 2026-12-21, the client's choice), shared with the files: the backups are
   in `db-backups/` (`db-backups/pgbackrest/` and `db-backups/logical/`), the files in `tenants/`. A second R2 API token
   for that bucket, Object Read and Write (pgBackRest deletes expired backups itself, so it needs delete). A lifecycle
   rule that deletes objects under `db-backups/logical/` after 35 days (pgBackRest never touches that prefix); **never a
   rule without a prefix: it would delete the customers' files**. **The risk of one bucket:** an R2 token covers the
   whole bucket, so whoever steals the app's key can delete the files and the backups. Therefore the server
   provider's own automatic backups must be on (a copy of the database outside Cloudflare), and the bucket is never
   emptied or deleted by hand. Bucket
   lock only if it is longer than 35 days, or pgBackRest cannot expire.
2. **Secrets:** generate the passphrase once: `openssl rand -base64 48`; store it in the password manager next to the
   master key. Never reuse it elsewhere.
3. **The database service** is [`deploy/coolify/database.yml`](../../../deploy/coolify/database.yml): the image of
   `docker/backup/Dockerfile` with **`init: true`** (required: pgBackRest's asynchronous archiver must not become a
   child of the postmaster), the pgBackRest settings of `docker/backup/compose.backup.yml` and WAL archiving
   (`wal_level=replica`, `archive_mode=on`, `archive_command=pgbackrest --stanza=app archive-push %p`,
   `archive_timeout=60`), run as `postgres` with a read-only root filesystem. Its variables
   (`deploy/coolify/database.env.example`): `BACKUP_S3_ENDPOINT=<account id>.r2.cloudflarestorage.com`,
   `BACKUP_S3_PORT=443`, `BACKUP_S3_REGION=auto`, `BACKUP_S3_KEY` / `_SECRET` / `BACKUP_CIPHER_PASS` from the
   secrets; no CA file (R2's public certificate).
4. **Stanza:** `docker exec "$DB" at-stanza-init` (creates the stanza, then `check` archives a WAL file). The
   container's user is `postgres`, so `docker exec` needs no `-u`.
5. **Scheduled jobs** (Coolify's Scheduled Tasks of the database resource, deploy-coolify.md section 5 step 8): 02:30
   IST `at-backup` (full backup, expire, logical dump, metrics, heartbeat ping `BACKUP_HEARTBEAT_URL`); 14:30 IST
   `env LOGICAL_DUMP=off at-backup diff` (a differential, so a restore replays at most half a day of WAL); every
   5 minutes `at-backup-metrics` into `BACKUP_METRICS_FILE` (the `backup-metrics` volume Grafana Alloy reads), so the
   alerts see fresh numbers.
6. **The first full backup** now: `docker exec "$DB" at-backup`; then `docker exec "$DB" pgbackrest info`.
7. Before the first pilot customer: the restore on the real server (deploy-coolify.md section 12) and the drill
   (section 7) against the real bucket once.

## 3. Restore the latest state (the server or its disk is lost)

Everything finished until about a minute before the loss comes back. On the Coolify server (on a new server: first
deploy-coolify.md sections 3-5, so the database resource exists with the same settings and secrets), as root, in a
clone of the repository:

```bash
# 1. stop everything that writes: Coolify > the app resource > Stop
# 2. restore: the newest backup plus every archived WAL after it, into the database's volume (the old data directory
#    is moved aside, never deleted), then the database starts, replays the WAL and opens on a new timeline
DB=$(docker ps -a --format '{{.Names}}' | grep '^postgres-')   # on a shared server: '^postgres-<our resource id>'
deploy/coolify/db-restore.sh "$DB"
# 3. checks, then the app
docker exec "$DB" psql -d app -Atc 'select pg_is_in_recovery()'   # f = open for writes
# Coolify > the app resource > Deploy (migrate must say "no pending migrations" for the same release)
curl -s https://app.axemtra.com/readyz                               # ready
docker exec "$DB" pgbackrest check    # archiving continues (a new timeline)
docker exec "$DB" at-backup           # a fresh full backup of the new timeline
```

Then sign in as a test user, open the asset list, and post on the status page. When everything is checked, remove the
old data directory the script kept (it prints its name):
`docker run --rm --volumes-from "$DB" --entrypoint rm "$(docker inspect -f '{{.Config.Image}}' "$DB")" -rf /var/lib/postgresql/18.before-restore-<time>`.

## 4. Restore to a point in time (bad deploy, a mass delete)

As section 3, with the moment just before the damage (UTC, from the logs, the audit log or GlitchTip):

```bash
deploy/coolify/db-restore.sh "$DB" --time '2026-12-16 10:41:59+00'
```

pgBackRest picks the newest backup that ends before that moment and replays WAL up to it, then the server opens on a
new timeline. **Everything after the moment is gone for every organisation**: when only one organisation is affected,
use section 5 instead and leave production alone.

## 5. Give back one organisation's data

A customer asks for their data as it was at a moment (a deleted register, a wrong import). We never roll back one
organisation inside the shared database. Instead:

1. Restore that moment to a **side server** (another container and volume, never archiving into the repository:
   `at-restore --side --time '<moment>'`; its `max_connections` must not be lower than production's: 120 on the
   Coolify server, 300 in the drill). On the Coolify server (the image and settings of the database container; the
   settings file holds secrets, so it is deleted at the end):

   ```bash
   IMG=$(docker inspect -f '{{.Config.Image}}' "$DB")
   docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$DB" | grep -v '^$' > /root/db.env && chmod 600 /root/db.env
   docker volume create at-side
   docker run --rm -u postgres --env-file /root/db.env -v at-side:/var/lib/postgresql --entrypoint at-restore "$IMG" \
     --side --time '<moment>'          # without --time: the latest state (the quarterly check)
   docker run -d --name at-side -u postgres --init --env-file /root/db.env -v at-side:/var/lib/postgresql "$IMG" \
     postgres -c max_connections=120
   docker exec at-side psql -d app -Atc 'select pg_is_in_recovery()'   # f once the WAL is replayed
   ```

   Locally: `docker compose ... --profile side run --rm postgres-side-restore --time '<moment>'` then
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
4. Delete the side server and its volume (on the server: `docker rm -f at-side && docker volume rm at-side && rm
   /root/db.env`; locally: `docker compose ... --profile side rm -sf postgres-side`, remove the volume) and the local
   archive.

## 6. The logical dump (second line)

`at-backup` also uploads `logical/app-<time>.dump.enc` (pg_dump custom format, AES-256 with the same passphrase).
Use it if the pgBackRest repository is unreadable:

```bash
docker exec "$DB" at-dump list
docker exec "$DB" at-dump fetch db-backups/logical/app-20261216T210000Z.dump.enc /var/lib/pgbackrest/app.dump
docker exec "$DB" createdb restored && docker exec "$DB" pg_restore -d restored /var/lib/pgbackrest/app.dump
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

**Measured 2026-12-18 with the Coolify files** (`deploy/coolify/local-test.sh`, AUDIT B.128: the production
`database.yml` with its read-only container, MinIO over HTTPS for R2, the whole app; a small database after two
sign-ups, 22 MB): full backup with the logical dump 3.4 s; the last change's WAL in the bucket 0.7 s after a switch;
the database's volume **deleted**, then `db-restore.sh` into a new volume: files 10.1 s, WAL replay until open for
writes 6.3 s, 19.2 s for the database, **50.2 s from the deleted volume to the app answering `/readyz`** through the
proxy, the change made after the backup still there.

On a real server the restore time grows with the database size and R2's bandwidth (a restore reads the newest full
backup plus the WAL since it): at 1 GB expect a few minutes, at 50 GB about half an hour; the WAL replay is bounded by
one day of changes because a full backup runs every night. Both stay far inside the 4-hour RTO; re-measure in every
quarterly drill and against the real bucket.

## 8. Quarterly drill checklist

Every quarter (January, April, July, October) and before the first pilot customer. Record the result in
`docs/AUDIT.md` (a line under B.117 or a new entry) with the timings.

- [ ] `pgbackrest info` on production: a full backup from last night; the oldest backup at least 35 days back (once
      the service is that old); `at-backup-metrics` fresh in Grafana; the Better Stack heartbeat green.
- [ ] `docker exec "$DB" pgbackrest verify` on production: no errors.
- [ ] Run `scripts/backup/restore-drill.sh` on the current `main`: PASS; note the timings.
- [ ] Restore **production's** latest backup to a side server on the Coolify server (section 5 step 1, `--side`,
      no `--time`), then:
      row counts of the largest tables against production (`select count(*) from app.asset` ...), `migrate` says no
      pending migrations, the api image against it answers `/readyz` ready. Time it: that is the real RTO.
- [ ] Restore one point in time of production to the side server and export one test organisation with
      `tenant:export`; open the archive.
- [ ] Fetch and restore last night's logical dump into a scratch database.
- [ ] The passphrase and the master key in the password manager open the backups (the restores above prove it).
- [ ] Delete the side server, its volume and every downloaded archive or dump.
- [ ] Anything slower than last time or failing: an AUDIT section C item.
