#!/usr/bin/env bash
# The production compose files on THIS machine (ED-97): deploy/coolify/docker-compose.yml (the app) and
# deploy/coolify/database.yml (the database with pgBackRest, the founder's choice of 2026-12-18) with the local
# stand-ins of compose.local.yml (MinIO over HTTPS for the backup bucket, MinIO for the files bucket, Mailpit for SMTP,
# Traefik for Coolify's proxy), fake domains reached with curl --resolve (no hosts file). Then the container checks,
# deploy/coolify/smoke.sh, and the backups: the stanza, a full backup with the logical dump, a change archived as WAL
# only, the database's volume DELETED, a restore into a new volume with deploy/coolify/db-restore.sh (the server's
# procedure), timed until the app answers again, the change still there, and smoke.sh once more.
#
#   deploy/coolify/local-test.sh            build, start, check, stop and delete the stack (volumes too)
#   SMALL=1 deploy/coolify/local-test.sh    the small shared server (ED-104): small-server.yml and small-server-database.yml
#                                           with their own limits; the images are built first, the stack only takes them
#   KEEP=1 deploy/coolify/local-test.sh     leave it running (stop: docker compose -p atcoolify down -v)
#   REMOVE_IMAGES=1 ...                     also delete the five images it built
#   DB_IMAGE_FROM=<image> ...               start the database on an OLDER database image (for example the one a server
#                                           runs: ghcr.io/altisinfonet/asset_management/postgres:<commit>), back up with
#                                           it, then move to this build's image as the runbook's "a new version" does
#                                           (deploy-coolify.md section 17): the new image must read the old backups and
#                                           WAL (pgbackrest info, archive-get, verify) and restores from them
#   PROJECT, LOCAL_HTTPS_PORT, LOCAL_HTTP_PORT, LOCAL_MINIO_PORT, LOCAL_MAILPIT_UI_PORT   another project / ports
#
# Every password and key is generated here at run time; nothing is written into the repository. Compose project
# `atcoolify`, ports 472xx only (never the founder's stack).
set -euo pipefail
cd "$(dirname "$0")/../.."

PROJECT="${PROJECT:-atcoolify}"
WORK="$(mktemp -d)"
ENV_FILE="$WORK/coolify.env"
HTTPS_PORT="${LOCAL_HTTPS_PORT:-47243}"
HTTP_PORT="${LOCAL_HTTP_PORT:-47280}"
MINIO_PORT="${LOCAL_MINIO_PORT:-47290}"
MAILPIT_PORT="${LOCAL_MAILPIT_UI_PORT:-47225}"
hex() { openssl rand -hex "$1"; }
# the master key file the server keeps (runbook section 2); Docker Desktop on Windows needs a C:/ path
KEY_PATH="$WORK/master_key"
openssl rand -base64 32 >"$KEY_PATH"
chmod 0444 "$KEY_PATH" # a throw-away key; the server keeps its key 0400 for uid 1000
command -v cygpath >/dev/null 2>&1 && KEY_PATH="$(cygpath -m "$KEY_PATH")"

cat >"$ENV_FILE" <<EOF
APP_DOMAIN=app.at.test
SITE_DOMAIN=at.test
DOCS_DOMAIN=docs.at.test
SUPPORT_EMAIL=support@at.test
DATABASE_NETWORK=${PROJECT}_database
POSTGRES_HOST=postgres
POSTGRES_PORT=5432
POSTGRES_DB=app
POSTGRES_SSLMODE=disable
PGBOUNCER_SERVER_TLS_SSLMODE=disable
POSTGRES_SUPERUSER_PASSWORD=$(hex 24)
BACKUP_S3_ENDPOINT=backup-store
BACKUP_S3_PORT=9000
BACKUP_S3_REGION=auto
BACKUP_S3_BUCKET=axemtra
BACKUP_S3_KEY=bk$(hex 8)
BACKUP_S3_KEY_SECRET=$(hex 20)
BACKUP_CIPHER_PASS=$(openssl rand -base64 48 | tr -d '\n')
APP_OWNER_PASSWORD=$(hex 24)
APP_USER_PASSWORD=$(hex 24)
APP_OPERATOR_PASSWORD=$(hex 24)
APP_IDENTITY_PASSWORD=$(hex 24)
APP_RETENTION_PASSWORD=$(hex 24)
MASTER_KEY_FILE_PATH=$KEY_PATH
S3_ENDPOINT=http://minio:9000
S3_PUBLIC_ENDPOINT=http://localhost:$MINIO_PORT
WEB_FILES_ORIGIN=http://localhost:$MINIO_PORT
S3_REGION=us-east-1
S3_BUCKET=axemtra
S3_ACCESS_KEY_ID=at$(hex 8)
S3_SECRET_ACCESS_KEY=$(hex 20)
S3_CREATE_BUCKET=true
SMTP_URL=smtp://mailpit:1025
MAIL_FROM=Axemtra <no-reply@at.test>
SIGNUP_ENABLED=true
IMAGE_NAMESPACE=$PROJECT
IMAGE_TAG=local
DB_IMAGE_TAG=18
SOURCE_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo local)
LOCAL_HTTPS_PORT=$HTTPS_PORT
LOCAL_HTTP_PORT=$HTTP_PORT
LOCAL_MINIO_PORT=$MINIO_PORT
LOCAL_MAILPIT_UI_PORT=$MAILPIT_PORT
EOF

PROD=(-f deploy/coolify/docker-compose.yml)
DBFILE=(-f deploy/coolify/database.yml)
if [ "${SMALL:-0}" = 1 ]; then
  PROD=(-f deploy/coolify/small-server.yml)
  DBFILE=(-f deploy/coolify/small-server-database.yml)
  echo SEARCH_NOINDEX=true >>"$ENV_FILE"
fi
LOCAL=("${PROD[@]}" "${DBFILE[@]}" -f deploy/coolify/compose.local.yml)
compose() { docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${LOCAL[@]}" "$@"; }
cleanup() {
  if [ "${KEEP:-0}" != 1 ]; then
    compose down -v --remove-orphans >/dev/null 2>&1 || true
    [ -z "${DB_IMAGE_FROM:-}" ] || docker image rm "$PROJECT/postgres:from" >/dev/null 2>&1 || true # the tag only
    if [ "${REMOVE_IMAGES:-0}" = 1 ]; then
      docker image rm "$PROJECT/api:local" "$PROJECT/web:local" "$PROJECT/site:local" "$PROJECT/docs:local" \
        "$PROJECT/postgres:18" >/dev/null 2>&1 || true
    fi
  else
    echo "left running (KEEP=1); env file: $ENV_FILE"
  fi
  [ "${KEEP:-0}" = 1 ] || rm -rf "$WORK"
}
trap cleanup EXIT

FAILED=0
ok() { echo "ok   $*"; }
bad() {
  echo "FAIL $*"
  FAILED=1
}
now() { date +%s.%N; }
secs() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.1f", b - a }'; }

echo "== the production files alone"
docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${PROD[@]}" config -q && ok "docker compose config is valid (app)"
docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${DBFILE[@]}" config -q && ok "docker compose config is valid (database)"
config="$(docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${PROD[@]}" config)"
dbconfig="$(docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${DBFILE[@]}" config)"
if printf '%s\n%s\n' "$config" "$dbconfig" | grep -qE '^\s+ports:|published:'; then bad "a production file publishes a port"; else ok "no port is published (app, database)"; fi
n="$(printf '%s\n' "$config" | grep -c 'traefik.http.routers.at-[a-z]*.rule' || true)"
[ "$n" = 5 ] && ok "five Traefik routers (api, app, http redirect, site, docs)" || bad "$n Traefik routers"

echo "== build (api once, web, site, docs, the database with pgBackRest)"
# always from the full files: the small server's have nothing to build
docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f deploy/coolify/docker-compose.yml -f deploy/coolify/database.yml \
  build postgres migrate web site docs

if [ -n "${DB_IMAGE_FROM:-}" ]; then
  echo "== the database starts on the older image $DB_IMAGE_FROM"
  docker image inspect "$DB_IMAGE_FROM" >/dev/null 2>&1 || docker pull -q "$DB_IMAGE_FROM" >/dev/null
  docker tag "$DB_IMAGE_FROM" "$PROJECT/postgres:from"
  sed -i 's/^DB_IMAGE_TAG=.*/DB_IMAGE_TAG=from/' "$ENV_FILE"
fi

echo "== start"
compose up -d --no-build --wait --wait-timeout 900

echo "== containers"
for svc in postgres pgbouncer migrate api worker scheduler web site docs; do
  cid="$(compose ps -a -q "$svc")"
  got="$(docker inspect -f '{{.Config.User}}|{{.HostConfig.ReadonlyRootfs}}|{{.HostConfig.CapDrop}}|{{.HostConfig.SecurityOpt}}' "$cid")"
  user="${got%%|*}"
  if [ -n "$user" ] && [ "$user" != root ] && [ "$user" != 0 ] && [[ "$got" == *"|true|[ALL]|[no-new-privileges:true]" ]]; then
    ok "$svc: user $user, read-only, no capabilities, no-new-privileges"
  else
    bad "$svc: $got"
  fi
done
for svc in postgres api worker scheduler pgbouncer web site docs clamav; do
  h="$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q "$svc")")"
  [ "$h" = healthy ] && ok "$svc healthy" || bad "$svc is $h"
done
m="$(docker inspect -f '{{.State.ExitCode}}' "$(compose ps -a -q migrate)")"
[ "$m" = 0 ] && ok "migrate finished (exit 0)" || bad "migrate exit $m"
if compose exec -T api node -e "require('fs').writeFileSync('/app/x','x')" 2>/dev/null; then
  bad "the api could write to its root filesystem"
else
  ok "the api cannot write to its root filesystem"
fi
compose exec -T worker node -e "fetch('http://127.0.0.1:9464/healthz').then(r=>r.text()).then(t=>console.log('worker /healthz', t))"
compose exec -T scheduler node -e "fetch('http://127.0.0.1:9464/healthz').then(r=>r.text()).then(t=>console.log('scheduler /healthz', t))"
docker port "$(compose ps -q api)" 2>/dev/null | grep -q . && bad "the api publishes a port" || ok "the api publishes no port (ops 9464 and 3000 internal)"
DB="$(compose ps -q postgres)"
dbx() { docker exec "$DB" "$@"; } # as the container's user, postgres
psql_() { dbx psql -X -At -d app -c "$1"; }
docker port "$DB" 2>/dev/null | grep -q . && bad "the database publishes a port" || ok "the database publishes no port"
# the superuser with its right password over the network: refused by pg_hba.conf before any password check
su_net="$(dbx sh -c "PGPASSWORD=\$POSTGRES_PASSWORD psql -X -h postgres -U postgres -d app -Atc 'select 1'" 2>&1 || true)"
case "$su_net" in
  *"pg_hba.conf rejects"*) ok "the superuser cannot sign in over the network, even with its password (pg_hba.conf)" ;;
  *) bad "superuser over the network: $su_net" ;;
esac
roles="$(psql_ "select string_agg(rolname, ',' order by rolname) from pg_roles where rolname like 'app\\_%'")"
[ "$roles" = app_identity,app_operator,app_owner,app_retention,app_user ] && ok "the five roles were made on the first start ($roles)" || bad "roles: $roles"
psql_ "select name || '=' || current_setting(name) from pg_settings where name in
  ('shared_buffers', 'effective_cache_size', 'work_mem', 'max_connections', 'archive_mode', 'wal_level', 'ssl') order by name" | tr '\n' ' '
echo

smoke() {
  APP_DOMAIN=app.at.test SITE_DOMAIN=at.test DOCS_DOMAIN=docs.at.test HTTPS_PORT="$HTTPS_PORT" HTTP_PORT="$HTTP_PORT" \
    RESOLVE_IP=127.0.0.1 INSECURE=1 NOINDEX="${SMALL:-0}" MAILPIT_URL="http://127.0.0.1:$MAILPIT_PORT" \
    bash deploy/coolify/smoke.sh || FAILED=1
}
readyz() {
  curl -sk -o /dev/null -w '%{http_code}' --max-time 5 --resolve "app.at.test:$HTTPS_PORT:127.0.0.1" \
    "https://app.at.test:$HTTPS_PORT/readyz" || true
}
orgs() { psql_ "select count(*) from identity.tenant_directory"; }

echo "== through the proxy"
smoke

echo "== memory in use (limits: deploy-coolify.md, Server size)"
docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' $(compose ps -q) | sed "s/^$PROJECT-//"

echo "== backups: pgBackRest to the backup bucket (MinIO over HTTPS standing in for R2)"
t="$(now)"
dbx at-stanza-init >/dev/null && ok "stanza created; pgbackrest check archived a WAL file ($(secs "$t" "$(now)") s)" || bad "at-stanza-init"
t="$(now)"
if dbx at-backup full >"$WORK/backup.log" 2>&1; then
  ok "full backup, expire and the logical dump ($(secs "$t" "$(now)") s; database $(psql_ "select pg_size_pretty(pg_database_size('app'))"))"
else
  bad "at-backup: $(tail -5 "$WORK/backup.log")"
fi
dbx pgbackrest info | sed -n '1,12p'
dbx at-dump list | grep -q '^db-backups/logical/app-' && ok "the logical dump is in the bucket" || bad "no logical dump in the bucket"
# one bucket for the files (tenants/) and the backups: every backup object must stay in db-backups/
keys="$(dbx at-s3 list)"
[ -n "$keys" ] && ! printf '%s\n' "$keys" | grep -qv '^db-backups/' && ok "every backup object is under db-backups/ ($(printf '%s\n' "$keys" | wc -l) objects)" || bad "backup objects outside db-backups/"
dbx sh -c 'at-backup-metrics && cat "$BACKUP_METRICS_FILE"' | grep -q 'pgbackrest_backup_last_completion_timestamp_seconds{type="full"}' &&
  ok "the backup metrics file (Grafana's backup-age alert) has the full backup" || bad "at-backup-metrics"
ORGS_AT_BACKUP="$(orgs)"

echo "== a change after the backup (a second sign-up): only the archived WAL holds it"
smoke
ORGS_BEFORE="$(orgs)"
[ "$ORGS_BEFORE" -gt "$ORGS_AT_BACKUP" ] && ok "organisations: $ORGS_AT_BACKUP at the backup, $ORGS_BEFORE now" || bad "no new organisation ($ORGS_BEFORE)"
t="$(now)"
wal="$(psql_ "select pg_walfile_name(pg_switch_wal())")"
for _ in $(seq 1 120); do
  last="$(psql_ "select coalesce(last_archived_wal, '') from pg_stat_archiver")"
  [[ "$last" > "$wal" || "$last" == "$wal" ]] && break
  sleep 1
done
[[ "$last" > "$wal" || "$last" == "$wal" ]] && ok "WAL $wal archived to the bucket ($(secs "$t" "$(now)") s after the switch)" || bad "WAL $wal not archived (last: $last)"

if [ -n "${DB_IMAGE_FROM:-}" ]; then
  echo "== a new version of the database image (deploy-coolify.md section 17, step 6): $DB_IMAGE_FROM -> this build"
  old_version="$(dbx pgbackrest version)"
  old_label="$(dbx pgbackrest info | sed -n 's/^ *full backup: \([0-9A-Z-]*\)$/\1/p' | tail -n 1)"
  sed -i 's/^DB_IMAGE_TAG=.*/DB_IMAGE_TAG=18/' "$ENV_FILE"
  t="$(now)"
  compose up -d --no-build --no-deps --wait --wait-timeout 300 postgres >/dev/null 2>&1 || bad "the database did not come back on the new image"
  DB="$(compose ps -q postgres)"
  [ "$(docker inspect -f '{{.Config.Image}}' "$DB")" = "$PROJECT/postgres:18" ] &&
    ok "the database runs this build's image on the same volume ($(secs "$t" "$(now)") s; $old_version -> $(dbx pgbackrest version), $(psql_ "show server_version"))" ||
    bad "the database runs $(docker inspect -f '{{.Config.Image}}' "$DB")"
  dbx pgbackrest info | sed -n '1,8p'
  new_label="$(dbx pgbackrest info | sed -n 's/^ *full backup: \([0-9A-Z-]*\)$/\1/p' | tail -n 1)"
  [ -n "$old_label" ] && [ "$new_label" = "$old_label" ] && grep -q 'status: ok' <<<"$(dbx pgbackrest info)" &&
    ok "pgbackrest info on the new image lists the old image's full backup ($old_label), status ok" ||
    bad "pgbackrest info: '$new_label', expected '$old_label'"
  # inside one sh -c: Git Bash on Windows would rewrite a lone /tmp/... argument into a Windows path
  if dbx sh -c 'pgbackrest archive-get "$1" /tmp/wal-check && stat -c %s /tmp/wal-check && rm -f /tmp/wal-check' \
    sh "$wal" >"$WORK/archive-get.log" 2>&1 && [ "$(tail -n 1 "$WORK/archive-get.log")" = 16777216 ]; then
    ok "archive-get on the new image reads WAL $wal archived by the old one (16 MiB, decrypted)"
  else
    bad "archive-get $wal: $(tail -5 "$WORK/archive-get.log")"
  fi
  if dbx pgbackrest verify >"$WORK/verify.log" 2>&1; then
    ok "pgbackrest verify on the new image: every backup file and WAL file of the repository checks out"
  else
    bad "pgbackrest verify: $(tail -3 "$WORK/verify.log")"
  fi
  dbx pgbackrest check >/dev/null 2>&1 && ok "archiving continues from the new image (pgbackrest check)" || bad "pgbackrest check on the new image"
  for _ in $(seq 1 60); do
    [ "$(readyz)" = 200 ] && break
    sleep 1
  done
  [ "$(readyz)" = 200 ] && ok "the app answers /readyz 200 after the database's restart" || bad "/readyz $(readyz) after the move"
  [ "$(orgs)" = "$ORGS_BEFORE" ] && ok "no organisation lost in the move ($ORGS_BEFORE)" || bad "organisations after the move: $(orgs)"
fi

echo "== disaster: the database's volume is deleted; restore into a NEW volume with db-restore.sh"
T0="$(now)"
compose stop web api worker scheduler pgbouncer >/dev/null 2>&1
compose rm -sf postgres >/dev/null 2>&1
docker volume rm "${PROJECT}_pgdata" >/dev/null && ok "volume ${PROJECT}_pgdata deleted"
compose create --no-recreate postgres >/dev/null 2>&1
DB="$(compose ps -a -q postgres)"
if bash deploy/coolify/db-restore.sh "$DB" | tee "$WORK/restore.log"; then
  ok "db-restore.sh: the database is open for writes"
else
  bad "db-restore.sh failed"
fi
T1="$(now)"
compose up -d --no-build --wait --wait-timeout 600 >/dev/null 2>&1 || bad "the stack did not come back healthy"
for _ in $(seq 1 120); do
  [ "$(readyz)" = 200 ] && break
  sleep 1
done
T2="$(now)"
[ "$(readyz)" = 200 ] && ok "the app answers /readyz 200 through the proxy on the restored database" || bad "/readyz $(readyz)"
ORGS_AFTER="$(orgs)"
[ "$ORGS_AFTER" = "$ORGS_BEFORE" ] && ok "every organisation is back, including the one only the WAL held ($ORGS_AFTER)" ||
  bad "organisations after the restore: $ORGS_AFTER, expected $ORGS_BEFORE"
dbx pgbackrest check >/dev/null 2>&1 && ok "archiving continues from the restored database (pgbackrest check)" || bad "pgbackrest check after the restore"
echo "restore timings: database $(grep database_restore_total_seconds "$WORK/restore.log" | cut -d= -f2) s" \
  "(files $(grep restore_files_seconds "$WORK/restore.log" | cut -d= -f2) s, WAL replay $(grep wal_replay_seconds "$WORK/restore.log" | cut -d= -f2) s)," \
  "app back $(secs "$T1" "$T2") s, disaster to the app ready $(secs "$T0" "$T2") s"

echo "== the restored stack, end to end (a third sign-up writes to it)"
smoke

[ "$FAILED" = 0 ] && echo "local test: all checks passed" || {
  echo "local test: FAILED"
  compose ps -a
  exit 1
}
