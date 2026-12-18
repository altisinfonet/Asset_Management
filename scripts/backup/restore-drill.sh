#!/usr/bin/env bash
# The timed restore drill (M6-MON-03, never cut; AUDIT B.117). Builds a throw-away stack of its own (compose project
# `atops`, host ports 41000-41009, a MinIO over HTTPS standing in for Cloudflare R2), seeds it, takes backups, writes
# more, then restores into FRESH database volumes and proves the result exactly:
#
#   1. seed: the demo organisations (Acme, Globex) and the performance dataset (scripts/ci/perf-seed.sh)
#   2. stanza, full backup 1, more data, moment T1 (snapshot S1), full backup 2, more data (snapshot S2), the logical
#      dump; how long a commit takes to reach the bucket (RPO); the bucket holds only ciphertext
#   3. disaster: the database container and its volume are deleted; restore LATEST into a new volume; every table's
#      row count and checksum equals S2, roles / RLS / policies / grants equal the original, migrations clean, the api
#      boots on it and a signed-in request works, WAL archiving resumes (timed: the RTO)
#   4. restore to the POINT IN TIME T1 into a new volume: every table equals S1 (backup 1 chosen automatically)
#   5. one organisation: restore T1 to a SIDE server (never archives), `tenant:export --slug acme`, the archive holds
#      Acme's assets at T1 and nothing of Globex
#   6. the logical dump: fetched, decrypted, restored into a scratch database, every table equals S2
#   7. `pgbackrest verify`, `info`, an expire dry run
# A report with the timings is written to $DRILL_OUT/drill-report.md and printed. Everything is removed at the end
# (`down -v`) unless KEEP_STACK=1; images are kept for a re-run (remove them with REMOVE_IMAGES=1).
#
#   scripts/backup/restore-drill.sh
#   DRILL_ASSETS=50000 scripts/backup/restore-drill.sh      # a bigger dataset (default 5,000 assets per organisation)
#
# Environment (all optional): COMPOSE_PROJECT (atops), PORT_BASE (41000), DRILL_ASSETS (5000), DRILL_OUT (a temp
# dir), API_IMAGE (atops-api:drill), BACKUP_PG_IMAGE (atops-postgres-backup:drill), BUILD_IMAGES (auto|1|0),
# KEEP_STACK (0), REMOVE_IMAGES (0). Secrets (bucket key, encryption passphrase) are generated per run.
set -euo pipefail
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")/../.."
PROJECT="${COMPOSE_PROJECT:-atops}"
PORT_BASE="${PORT_BASE:-41000}"
N="${DRILL_ASSETS:-5000}"
OUT="${DRILL_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/restore-drill.XXXXXX")}"
mkdir -p "$OUT"
export API_IMAGE="${API_IMAGE:-atops-api:drill}"
export BACKUP_PG_IMAGE="${BACKUP_PG_IMAGE:-atops-postgres-backup:drill}"
BUILD_IMAGES="${BUILD_IMAGES:-auto}"
API_URL="http://127.0.0.1:${PORT_BASE}"
DEMO_PASSWORD="${DEMO_PASSWORD:-Demo-Passw0rd-2026}"

rand() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }
ENV_FILE="$OUT/drill.env"
cat > "$ENV_FILE" <<EOF
API_IMAGE=$API_IMAGE
BACKUP_PG_IMAGE=$BACKUP_PG_IMAGE
API_PORT=$PORT_BASE
POSTGRES_PORT=$((PORT_BASE + 1))
PGBOUNCER_PORT=$((PORT_BASE + 2))
MAILPIT_SMTP_PORT=$((PORT_BASE + 3))
MAILPIT_UI_PORT=$((PORT_BASE + 4))
MINIO_PORT=$((PORT_BASE + 5))
MINIO_CONSOLE_PORT=$((PORT_BASE + 6))
CLAMD_PORT=$((PORT_BASE + 7))
WEB_PORT=$((PORT_BASE + 8))
S3_PUBLIC_ENDPOINT=http://localhost:$((PORT_BASE + 5))
SCAN_REQUIRED=false
SESSION_COOKIE_SECURE=true
BACKUP_S3_KEY=drill$(rand 6)
BACKUP_S3_KEY_SECRET=$(rand 24)
BACKUP_CIPHER_PASS=$(rand 32)
EOF

compose() {
  docker compose -f docker-compose.yml -f docker/compose.ci.yml -f docker/backup/compose.backup.yml \
    -p "$PROJECT" --env-file "$ENV_FILE" "$@"
}
pg() { compose exec -T "${PGSVC:-postgres}" psql -U postgres -d "${PGDB:-app}" -X -At -v ON_ERROR_STOP=1 "$@"; }
pgb() { compose exec -T -u postgres "${PGSVC:-postgres}" "$@"; }

log() { printf '[drill %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() {
  printf '[drill] FAIL: %s\n' "$*" >&2
  exit 1
}
now() { date +%s.%N; }
secs() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.1f", b - a }'; }
TIMINGS="$OUT/timings.txt"
: > "$TIMINGS"
timing() { printf '%s|%s\n' "$1" "$2" >> "$TIMINGS"; log "timing: $1 = $2 s"; }

teardown() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    log "failed (exit $rc); status and recent logs follow"
    compose --profile restore --profile side ps -a || true
    compose --profile side logs --no-color --tail=40 postgres postgres-side api backup-store 2>/dev/null || true
  fi
  if [ "${KEEP_STACK:-0}" != 1 ]; then
    log "tearing down (project $PROJECT)"
    compose --profile restore --profile side down -v --remove-orphans >/dev/null 2>&1 || true
    if [ "${REMOVE_IMAGES:-0}" = 1 ]; then docker image rm "$API_IMAGE" "$BACKUP_PG_IMAGE" >/dev/null 2>&1 || true; fi
  fi
  log "report and snapshots in $OUT"
  exit "$rc"
}
trap teardown EXIT

# ------------------------------------------------------------------ helpers
# Every table of every user schema: row count and an order-independent checksum of the rows' text.
snapshot() {
  pg <<'SQL'
select format(
  'select %L, count(*), md5(coalesce(string_agg(x::text, chr(10) order by x::text), %L)) from %I.%I x',
  n.nspname || '.' || c.relname, '', n.nspname, c.relname)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p') and not c.relispartition
   and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_%'
 order by 1
\gexec
SQL
}
# Roles, row-level security, policies and grants: what must survive a restore exactly.
security() {
  pg <<'SQL'
select 'role', rolname, rolsuper, rolbypassrls, rolcanlogin, rolcreaterole, rolinherit
  from pg_roles where rolname like 'app\_%' order by 2;
select 'member', r.rolname, m.rolname from pg_auth_members a join pg_roles r on r.oid = a.roleid
  join pg_roles m on m.oid = a.member where m.rolname like 'app\_%' order by 2, 3;
select 'rls', n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('app', 'identity') and c.relkind in ('r', 'p') order by 2, 3;
select 'policy', schemaname, tablename, policyname, permissive, roles::text, cmd, md5(coalesce(qual, '') || '|' || coalesce(with_check, ''))
  from pg_policies order by 2, 3, 4;
select 'grant', grantee, table_schema, privilege_type, count(*)
  from information_schema.role_table_grants where grantee like 'app\_%' group by 2, 3, 4 order by 2, 3, 4;
SQL
}
wait_primary() {
  local deadline=$(($(date +%s) + ${1:-900}))
  until [ "$(PGSVC="${2:-postgres}" pg -c 'select pg_is_in_recovery()' 2>/dev/null)" = f ]; do
    [ "$(date +%s)" -lt "$deadline" ] || fail "${2:-postgres} did not finish recovery"
    case "$(compose --profile side ps -a --format '{{.State}}' "${2:-postgres}" 2>/dev/null | head -n1)" in
      exited | dead) compose --profile side logs --no-color --tail=20 "${2:-postgres}"; fail "${2:-postgres} stopped during recovery" ;;
    esac
    sleep 1
  done
}
wait_exit0() { # one-shot service
  local deadline=$(($(date +%s) + 600)) state
  while :; do
    state="$(compose ps -a --format '{{.State}} {{.ExitCode}}' "$1" 2>/dev/null | head -n1)"
    case "$state" in "exited 0") return 0 ;; "exited "*) compose logs --no-color --tail=40 "$1"; fail "$1: $state" ;; esac
    [ "$(date +%s)" -lt "$deadline" ] || fail "$1 did not finish"
    sleep 2
  done
}
compare() { # name expected actual
  if diff -u "$2" "$3" > "$OUT/$1.diff"; then
    log "$1: identical ($(wc -l < "$2" | tr -d ' ') lines)"
  else
    head -n 40 "$OUT/$1.diff" >&2
    fail "$1 differs (see $OUT/$1.diff)"
  fi
}
hostpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
fresh_volume() { # stop everything that holds the database, delete the container and its volume
  compose stop api pgbouncer postgres >/dev/null 2>&1 || true
  compose rm -f -s postgres >/dev/null
  docker volume rm "${PROJECT}_pgdata" >/dev/null
}
seed_more() { # top the PERF assets of both organisations up to $1 and rename some of Acme's
  COMPOSE_PROJECT="$PROJECT" PERF_ASSETS="$1" PERF_M5=0 scripts/ci/perf-seed.sh >/dev/null
  pg -c "select set_config('app.tenant_id', (select tenant_id::text from identity.tenant_directory where slug = 'acme'), false);
         update app.asset set name = name || ' $2' where id in (
           select id from app.asset where asset_tag like 'PERF-%'
              and tenant_id = current_setting('app.tenant_id')::uuid order by id desc limit 250)" >/dev/null
}

# ------------------------------------------------------------------ 0. images
build() { # tag dockerfile-args...
  if [ "$BUILD_IMAGES" = 1 ] || { [ "$BUILD_IMAGES" = auto ] && ! docker image inspect "$1" >/dev/null 2>&1; }; then
    log "building $1"
    docker build -q -t "$@" >/dev/null
  fi
}
build "$BACKUP_PG_IMAGE" -f docker/backup/Dockerfile .
build "$API_IMAGE" -f apps/api/Dockerfile --target runtime --build-arg GIT_SHA=drill .
log "pgBackRest $(docker run --rm --entrypoint pgbackrest "$BACKUP_PG_IMAGE" version), $(docker run --rm --entrypoint postgres "$BACKUP_PG_IMAGE" --version)"

# ------------------------------------------------------------------ 1. stack and seed
log "starting postgres (WAL archiving to the MinIO stand-in), pgbouncer, migrate with the demo seed"
compose config -q
compose up -d postgres pgbouncer pgbouncer-reload migrate >/dev/null
wait_exit0 migrate
t=$(now)
pgb at-stanza-init >/dev/null
timing stanza_create_and_check "$(secs "$t" "$(now)")"

log "performance dataset: $N assets per organisation (M5 data model, reduced history and audit)"
t=$(now)
COMPOSE_PROJECT="$PROJECT" PERF_ASSETS="$N" PERF_LICENSES=200 PERF_AUDIT=20000 PERF_HISTORY=20000 \
  PERF_DELIVERIES=2000 scripts/ci/perf-seed.sh >/dev/null
timing seed "$(secs "$t" "$(now)")"
DB_SIZE="$(pg -c "select pg_size_pretty(pg_database_size('app'))")"
log "database size: $DB_SIZE"

# ------------------------------------------------------------------ 2. backups and changes
t=$(now)
pgb env LOGICAL_DUMP=off at-backup full >/dev/null
timing full_backup_1 "$(secs "$t" "$(now)")"

seed_more $((N + 500)) 'after-backup-1'
T1="$(pg -c "select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00'")"
snapshot > "$OUT/s1.txt"
pg -c "select d.slug, count(*) from app.asset a join identity.tenant_directory d on d.tenant_id = a.tenant_id group by 1 order by 1" > "$OUT/s1-assets.txt"
log "T1 = $T1 ($(wc -l < "$OUT/s1.txt" | tr -d ' ') tables)"
sleep 2

t=$(now)
pgb env LOGICAL_DUMP=off at-backup full >/dev/null
timing full_backup_2 "$(secs "$t" "$(now)")"

seed_more $((N + 1000)) 'after-backup-2'
# RPO: how long the last commit takes to reach the bucket WITHOUT forcing a WAL switch (archive_timeout=60)
read -r WALFILE < <(pg -c 'select pg_walfile_name(pg_current_wal_lsn())')
t=$(now)
until [ "$(pg -c "select coalesce(last_archived_wal >= '$WALFILE', false) from pg_stat_archiver")" = t ]; do
  [ "$(secs "$t" "$(now)" | cut -d. -f1)" -lt 300 ] || fail "WAL $WALFILE not archived within 300 s"
  sleep 1
done
timing commit_to_bucket_rpo "$(secs "$t" "$(now)")"
snapshot > "$OUT/s2.txt"
security > "$OUT/security-before.txt"

t=$(now)
DUMP_KEY="$(pgb at-dump create | awk '{print $1}')"
timing logical_dump "$(secs "$t" "$(now)")"
log "logical dump: $DUMP_KEY"

# encryption at rest: the bucket holds OpenSSL-format ciphertext ("Salted__"), never PostgreSQL pages or plain JSON
MAGIC=53616c7465645f5f
for key in pgbackrest/backup/app/backup.info "$DUMP_KEY" \
  "$(pgb at-s3 list pgbackrest/archive/app/ | grep -E '/[0-9A-F]{24}' | head -n1)"; do
  head="$(pgb at-s3 head-bytes "$key" 8)"
  [ "$head" = "$MAGIC" ] || fail "$key is not encrypted (first bytes $head)"
done
log "bucket objects are encrypted (backup.info, a WAL file, the logical dump)"
pgb pgbackrest info > "$OUT/pgbackrest-info-before.txt"
BUCKET_OBJECTS="$(pgb at-s3 list | wc -l | tr -d ' ')"

# ------------------------------------------------------------------ 3. disaster: restore LATEST into a fresh volume
log "disaster: the database container and its volume are deleted"
fresh_volume
RTO_START=$(now)
t=$(now)
compose run --rm postgres-restore >/dev/null
timing restore_latest_files "$(secs "$t" "$(now)")"
t=$(now)
compose up -d --no-deps postgres >/dev/null
wait_primary 900
timing restore_latest_wal_replay "$(secs "$t" "$(now)")"
snapshot > "$OUT/r-latest.txt"
compare latest-data "$OUT/s2.txt" "$OUT/r-latest.txt"
security > "$OUT/security-latest.txt"
compare latest-security "$OUT/security-before.txt" "$OUT/security-latest.txt"

MIGRATE_LOG="$(compose run --rm --no-deps -e SEED_DEMO_DATA=false migrate 2>&1)"
case "$MIGRATE_LOG" in *'no pending migrations'*) log "migrate on the restored database: no pending migrations" ;;
  *) printf '%s\n' "$MIGRATE_LOG" | tail -n 20 >&2; fail "migrate on the restored database did not report a clean state" ;; esac

compose up -d --no-deps pgbouncer minio mailpit >/dev/null
compose up -d --no-deps api >/dev/null
deadline=$(($(date +%s) + 240))
until curl -fsS --max-time 3 "$API_URL/readyz" > "$OUT/readyz.json" 2>/dev/null; do
  [ "$(date +%s)" -lt "$deadline" ] || fail "the api did not become ready on the restored database"
  sleep 1
done
login="$(curl -sS --max-time 10 -i -X POST "$API_URL/v1/auth/login" -H 'content-type: application/json' \
  -d "{\"email\":\"viewer@acme.example\",\"password\":\"$DEMO_PASSWORD\"}" | tr -d '\r')"
cookie="$(printf '%s\n' "$login" | sed -n 's/^[Ss]et-[Cc]ookie: \(__Host-at_session=[^;]*\).*/\1/p' | head -n1)"
[ -n "$cookie" ] || fail "demo sign-in on the restored database failed: $(printf '%s' "$login" | head -n1)"
assets="$(curl -fsS --max-time 10 -H "Cookie: $cookie" "$API_URL/v1/assets?limit=1&include_total=true")"
API_TOTAL="$(printf '%s' "$assets" | sed -n 's/.*"total":\([0-9]*\).*/\1/p')"
[ "${API_TOTAL:-0}" -ge 1 ] || fail "GET /v1/assets on the restored database: $assets"
RTO="$(secs "$RTO_START" "$(now)")"
timing rto_disaster_to_signed_in_request "$RTO"
log "api on the restored database: /readyz ready, demo viewer signed in, /v1/assets total=$API_TOTAL"
pgb pgbackrest check >/dev/null
log "WAL archiving resumed from the restored server (pgbackrest check)"

# ------------------------------------------------------------------ 4. restore to the point in time T1
log "point-in-time restore to T1 = $T1 into a fresh volume"
fresh_volume
t=$(now)
compose run --rm postgres-restore --time "$T1" >/dev/null
compose up -d --no-deps postgres >/dev/null
wait_primary 900
timing restore_pitr_total "$(secs "$t" "$(now)")"
snapshot > "$OUT/r-pitr.txt"
compare pitr-data "$OUT/s1.txt" "$OUT/r-pitr.txt"
security > "$OUT/security-pitr.txt"
compare pitr-security "$OUT/security-before.txt" "$OUT/security-pitr.txt"

# ------------------------------------------------------------------ 5. one organisation from a side server
log "one organisation: T1 restored to a side server, then tenant:export --slug acme"
t=$(now)
compose --profile side run --rm postgres-side-restore --time "$T1" >/dev/null
compose --profile side up -d --no-deps postgres-side >/dev/null
wait_primary 900 postgres-side
[ "$(PGSVC=postgres-side pg -c 'show archive_mode')" = off ] || fail "the side server archives WAL"
ACME_AT_T1="$(sed -n 's/^acme|//p' "$OUT/s1-assets.txt")"
GLOBEX_ID="$(PGSVC=postgres-side pg -c "select tenant_id from identity.tenant_directory where slug = 'globex'")"
compose up -d --no-deps minio >/dev/null
# The check runs in the api image (yauzl is in it): Acme's asset rows equal Acme's count at T1, no Globex id.
CHECK_JS="const y=require('yauzl');y.open('/tmp/acme.zip',{lazyEntries:true},(e,z)=>{if(e)throw e;let rows=-1,leak=0;
z.on('entry',en=>z.openReadStream(en,(e2,s)=>{const c=[];s.on('data',d=>c.push(d));s.on('end',()=>{const t=Buffer.concat(c).toString('utf8');
if(t.includes(process.env.OTHER))leak++;if(en.fileName==='data/assets.csv')rows=t.trim().split(/\r?\n/).length-1;z.readEntry();});}));
z.on('end',()=>{console.log('ROWS='+rows+' LEAKS='+leak);});z.readEntry();});"
EXPORT_OUT="$(compose run --rm --no-deps -e DATABASE_URL=postgres://app_user:dev@postgres-side:5432/app \
  -e OTHER="$GLOBEX_ID" -e CHECK_JS="$CHECK_JS" --entrypoint sh api -c \
  'node dist/cli/main.js tenant:export --slug acme --out /tmp/acme.zip >/tmp/export.log && tail -n1 /tmp/export.log && node -e "$CHECK_JS"' 2>&1)"
timing single_org_side_restore_and_export "$(secs "$t" "$(now)")"
printf '%s\n' "$EXPORT_OUT" | tail -n 2
case "$EXPORT_OUT" in *"ROWS=$ACME_AT_T1 LEAKS=0"*) log "acme archive: $ACME_AT_T1 assets as at T1, no Globex row" ;;
  *) fail "single-organisation export: expected ROWS=$ACME_AT_T1 LEAKS=0" ;; esac
compose --profile side rm -f -s postgres-side >/dev/null

# ------------------------------------------------------------------ 6. the logical dump, restored and compared
log "logical dump: fetch, decrypt, restore into a scratch database"
t=$(now)
pgb at-dump fetch "$DUMP_KEY" /var/lib/pgbackrest/check.dump >/dev/null
pg -c 'create database dumpcheck' >/dev/null
pgb pg_restore -d dumpcheck --exit-on-error /var/lib/pgbackrest/check.dump
timing logical_dump_fetch_and_restore "$(secs "$t" "$(now)")"
PGDB=dumpcheck snapshot > "$OUT/r-dump.txt"
compare dump-data "$OUT/s2.txt" "$OUT/r-dump.txt"
pg -c 'drop database dumpcheck' >/dev/null
pgb rm -f /var/lib/pgbackrest/check.dump

# ------------------------------------------------------------------ 7. repository checks
t=$(now)
pgb pgbackrest verify >/dev/null
timing verify_repository "$(secs "$t" "$(now)")"
pgb pgbackrest info > "$OUT/pgbackrest-info-after.txt"
pgb pgbackrest expire --dry-run --repo1-retention-full-type=count --repo1-retention-full=1 > "$OUT/expire-dry-run.txt" 2>&1 || true
grep -q 'expire full backup' "$OUT/expire-dry-run.txt" && log "expire dry run: the older full backup would be expired (keys may delete)"
METRICS="$(pgb at-backup-metrics)"
printf '%s\n' "$METRICS" > "$OUT/backup-metrics.prom"
printf '%s\n' "$METRICS" | grep -q '^pgbackrest_backup_last_completion_timestamp_seconds{type="full"}' ||
  fail "at-backup-metrics did not report the last full backup"

# ------------------------------------------------------------------ report
{
  echo "# Restore drill $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo
  echo "- Dataset: $N + 1,000 PERF assets per organisation (2 organisations, M5 data), database $DB_SIZE, $(wc -l < "$OUT/s2.txt" | tr -d ' ') tables"
  echo "- Bucket: $BUCKET_OBJECTS objects after two full backups, WAL and one logical dump (all encrypted)"
  echo "- Latest restore: every table's row count and checksum equal; roles, RLS, policies, grants equal; migrations clean; api ready, /v1/assets total=$API_TOTAL"
  echo "- Point in time T1: every table equal to the snapshot at T1"
  echo "- One organisation (acme) at T1 from a side server: $ACME_AT_T1 asset rows, no row of another organisation"
  echo "- Logical dump restored: every table equal"
  echo
  echo "| Step | Seconds |"
  echo "| --- | ---: |"
  sed 's/^\(.*\)|\(.*\)$/| \1 | \2 |/' "$TIMINGS"
  echo
  echo "Targets: RPO 15 min (measured: commit_to_bucket_rpo), RTO 4 h (measured: rto_disaster_to_signed_in_request)."
} > "$OUT/drill-report.md"
cat "$OUT/drill-report.md"
log "PASS"
