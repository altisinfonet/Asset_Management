#!/usr/bin/env bash
# Restore the Cloud's database on the Coolify server from its pgBackRest repository in the backup bucket (ED-97,
# deploy/coolify/database.yml; docs/engineering/runbooks/backup-and-restore.md section 3). Run ON THE SERVER as root
# (it drives Docker), with the app's pgbouncer, api, worker and scheduler stopped first (they must not write):
#
#   deploy/coolify/db-restore.sh <database container>                                    the latest state
#   deploy/coolify/db-restore.sh <database container> --time '2026-12-18 10:41:59+00'    a point in time
#
# It uses the container's own image, settings and volumes (nothing to retype):
#   1. stops the database container;
#   2. moves an existing data directory ASIDE on the same volume (/var/lib/postgresql/18.before-restore-<time>);
#      nothing is deleted: remove it by hand once the restored database is checked (it takes as much disk again);
#   3. `at-restore` in a throw-away container of the same image with the same volumes and network: the newest backup
#      (or the one before --time) from the bucket into the empty data directory;
#   4. starts the database: PostgreSQL fetches and replays the archived WAL, then opens for writes (a new timeline);
#   5. waits until it accepts writes and prints the time of each step.
# Then: start the app again (Coolify: Redeploy the app resource), `docker exec <database> pgbackrest check`, and a new
# full backup `docker exec <database> at-backup` (the runbook's list).
set -euo pipefail

db="${1:?usage: db-restore.sh <database container> [--time '<moment>']}"
shift
now() { date +%s.%N; }
secs() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.1f", b - a }'; }
log() { printf '%s db-restore: %s\n' "$(date -u +%H:%M:%S)" "$*"; }

image="$(docker inspect -f '{{.Config.Image}}' "$db")"
network="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{"\n"}}{{end}}' "$db" | head -1)"
[ -n "$network" ] || network="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$db")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 0700 "$work"
# the container's settings, secrets included: readable by root only, deleted on exit
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$db" | grep -v '^$' >"$work/db.env"
chmod 0600 "$work/db.env"

t0="$(now)"
log "stopping $db"
docker stop -t 120 "$db" >/dev/null

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
docker run --rm -u postgres --volumes-from "$db" --entrypoint bash "$image" -c "
  if [ -d /var/lib/postgresql/18 ] && [ -n \"\$(ls -A /var/lib/postgresql/18 2>/dev/null)\" ]; then
    mv /var/lib/postgresql/18 /var/lib/postgresql/18.before-restore-$stamp
    echo 'the old data directory is kept as /var/lib/postgresql/18.before-restore-$stamp'
  else
    rm -rf /var/lib/postgresql/18
    echo 'the data volume is empty'
  fi"

t1="$(now)"
log "restoring from the bucket ($*)"
docker run --rm -u postgres --env-file "$work/db.env" --volumes-from "$db" --network "$network" \
  --entrypoint at-restore "$image" "$@"
t2="$(now)"

log "starting $db: WAL replay"
docker start "$db" >/dev/null
for _ in $(seq 1 900); do
  if [ "$(docker exec "$db" psql -X -At -d app -c 'select pg_is_in_recovery()' 2>/dev/null || true)" = f ]; then
    break
  fi
  sleep 1
done
[ "$(docker exec "$db" psql -X -At -d app -c 'select pg_is_in_recovery()')" = f ] || {
  log "FAILED: the database did not open for writes; docker logs $db"
  exit 1
}
t3="$(now)"
log "open for writes (WAL file $(docker exec "$db" psql -X -At -d app -c 'select pg_walfile_name(pg_current_wal_lsn())'))"
echo "restore_files_seconds=$(secs "$t1" "$t2")"
echo "wal_replay_seconds=$(secs "$t2" "$t3")"
echo "database_restore_total_seconds=$(secs "$t0" "$t3")"
