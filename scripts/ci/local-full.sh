#!/usr/bin/env bash
# The long suites of .github/workflows/ci.yml on your own machine (GitHub runs them only on a release tag or from the
# "Run workflow" button). Windows with Git Bash and Docker Desktop; Linux works too. Stops at the first failure and
# prints what passed, what failed and what did not run.
#
#   scripts/ci/local-full.sh                      # every stage, in order (about two hours)
#   scripts/ci/local-full.sh preflight mobile     # only these stages
#   scripts/ci/local-full.sh --list
#
# It starts its OWN containers, networks and compose projects, all named atfull-<process id>-*, on ports 47300-47399,
# and removes only those (also on failure or Ctrl+C). It never touches the development stack (project `assettracker`).
# Keep ci.yml and this file in step: each stage runs the commands of the job of the same name.
set -euo pipefail

# Git Bash rewrites /paths in arguments of Windows programs; keep them as written for docker ONLY (exported for
# everything, it breaks the pnpm and npx shell shims).
docker() { MSYS_NO_PATHCONV=1 command docker "$@"; }
export TURBO_TELEMETRY_DISABLED=1

cd "$(dirname "$0")/../.."
ROOT="$PWD"
RUN="atfull-$$"
API_IMAGE_LOCAL="atfull-api:local"

# Ports: a block of 100 from LOCAL_FULL_PORT_BASE. Move the block if Docker says one is "already in use" while
# preflight found it free (a port stuck inside Docker Desktop, which Windows does not show).
B="${LOCAL_FULL_PORT_BASE:-47300}"
API_PG=$((B + 34)) API_SMTP=$((B + 25)) API_MAILUI=$((B + 26)) API_MINIO=$((B + 90)) API_MINIO2=$((B + 91))
API_CLAMD=$((B + 10)) API_BOUNCER=$((B + 64))
ST_API=$B ST_PG=$((B + 33)) ST_BOUNCER=$((B + 65)) ST_SMTP=$((B + 27)) ST_MAILUI=$((B + 28)) ST_MINIO=$((B + 92))
ST_CONSOLE=$((B + 93)) ST_CLAMD=$((B + 11)) ST_WEB=$((B + 1)) ST_SITE=$((B + 5))
PW_MOCK=$((B + 73)) PW_REAL=$((B + 74)) PW_SITE=$((B + 83)) PW_DOCS=$((B + 86))

ALL_STAGES=(preflight install web-e2e site-e2e docs-e2e api-e2e-pg16 api-e2e-pg18 mobile image compose-smoke web-e2e-real image-scan)

WORK="$(mktemp -d)"
STARTED="$WORK/containers"
NETWORKS="$WORK/networks"
PROJECTS="$WORK/projects"
: >"$STARTED" >"$NETWORKS" >"$PROJECTS"
: >"$WORK/empty.env"
# compose reads this instead of a .env of the checkout, as on the CI runner, which has none
EMPTY_ENV="$WORK/empty.env"
if command -v cygpath >/dev/null 2>&1; then EMPTY_ENV="$(cygpath -m "$EMPTY_ENV")"; fi
export COMPOSE_ENV_FILES="$EMPTY_ENV"

log() { printf '\n[local-full] %s\n' "$*"; }
host_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

PASSED=()
FAILED=""
STAGES=()

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  set +e
  local name
  while read -r name; do
    [ -n "$name" ] && docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$name" down -v --remove-orphans >/dev/null 2>&1
  done <"$PROJECTS"
  while read -r name; do
    [ -n "$name" ] && docker rm -f -v "$name" >/dev/null 2>&1
  done <"$STARTED"
  while read -r name; do
    [ -n "$name" ] && docker network rm "$name" >/dev/null 2>&1
  done <"$NETWORKS"
  rm -rf "$WORK"
  if [ ${#STAGES[@]} -gt 0 ]; then
    echo
    echo "================ local-full summary ================"
    local stage seen
    for stage in "${STAGES[@]}"; do
      seen="NOT RUN"
      case " ${PASSED[*]-} " in *" $stage "*) seen="PASS" ;; esac
      [ "$stage" = "$FAILED" ] && seen="FAIL"
      printf '  %-8s %s\n' "$seen" "$stage"
    done
    if [ "$rc" -eq 0 ]; then echo "RESULT: PASS"; else echo "RESULT: FAIL${FAILED:+ (stage $FAILED)}"; fi
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# run_container <name> <docker run arguments...>: recorded before it starts, so a half-started one is removed too
run_container() {
  local name="$RUN-$1"
  shift
  echo "$name" >>"$STARTED"
  docker run -d --name "$name" "$@" >/dev/null
}

wait_for() { # <seconds> <what> <command...>
  local deadline=$(($(date +%s) + $1)) what="$2"
  shift 2
  until "$@" >/dev/null 2>&1; do
    [ "$(date +%s)" -lt "$deadline" ] || { echo "timed out waiting for $what" >&2; return 1; }
    sleep 2
  done
}

# ---------------------------------------------------------------- stages

stage_preflight() {
  docker version --format 'docker {{.Server.Version}}'
  docker compose version
  node -v
  pnpm -v
  git rev-parse --short HEAD
  # every port of ours must be free
  node -e '
    const net = require("node:net");
    const busy = [];
    (async () => {
      for (const port of process.argv.slice(1).map(Number)) {
        await new Promise((done) => {
          const s = net.createServer();
          s.once("error", () => { busy.push(port); done(); });
          s.listen(port, "0.0.0.0", () => s.close(done));
        });
      }
      if (busy.length) { console.error("ports in use: " + busy.join(", ")); process.exit(1); }
      console.log("the ports of this script are free");
    })();
  ' $API_PG $API_SMTP $API_MAILUI $API_MINIO $API_MINIO2 $API_CLAMD $API_BOUNCER $ST_API $ST_PG $ST_BOUNCER \
    $ST_SMTP $ST_MAILUI $ST_MINIO $ST_CONSOLE $ST_CLAMD $PW_MOCK $PW_REAL $PW_SITE $PW_DOCS
}

stage_install() {
  pnpm install --frozen-lockfile
}

stage_web_e2e() {
  pnpm --filter "@assettracker/web^..." run build
  pnpm --filter @assettracker/web exec playwright install chromium
  E2E_PORT=$PW_MOCK pnpm --filter @assettracker/web test:e2e --retries=1
}

stage_site_e2e() {
  pnpm turbo run build --filter=@assettracker/site...
  pnpm --filter @assettracker/site exec playwright install chromium
  SITE_E2E_PORT=$PW_SITE pnpm --filter @assettracker/site test:e2e --retries=1
}

stage_docs_e2e() {
  pnpm turbo run build --filter=@assettracker/docs...
  pnpm --filter @assettracker/docs exec playwright install chromium
  DOCS_E2E_PORT=$PW_DOCS pnpm --filter @assettracker/docs test:e2e --retries=1
}

api_e2e() { # <postgres major>
  local pg="$1" net="$RUN-net$1" db="$RUN-pg$1" host="localhost"
  pnpm --filter "@assettracker/api..." run build
  pnpm --filter @assettracker/api test

  echo "$net" >>"$NETWORKS"
  docker network create "$net" >/dev/null
  # max_connections as in docker-compose.yml: more cores than a runner means more clients at once
  run_container "pg$pg" --network "$net" --network-alias postgres -p "$API_PG:5432" --shm-size 512m \
    -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=app "postgres:$pg" -c max_connections=300
  run_container "mail$pg" -p "$API_SMTP:1025" -p "$API_MAILUI:8025" axllent/mailpit:v1.34.0
  run_container "minio$pg" -p "$API_MINIO:9000" --user 0 \
    -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin-dev chainguard/minio:latest server /data
  run_container "minio2$pg" -p "$API_MINIO2:9000" --user 0 \
    -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin-dev -e MINIO_SITE_REGION=ap-south-1 \
    chainguard/minio:latest server /data
  run_container "clamav$pg" -p "127.0.0.1:$API_CLAMD:3310" \
    -e CLAMD_CONF_StreamMaxLength=105M -e CLAMD_CONF_MaxFileSize=105M -e CLAMD_CONF_MaxScanSize=210M \
    -e CLAMD_CONF_AlertExceedsMax=yes -e CLAMD_CONF_AlertEncryptedArchive=yes \
    --health-cmd /usr/local/bin/clamdcheck.sh --health-interval 10s --health-retries 60 clamav/clamav:stable
  clamav_healthy() { [ "$(docker inspect -f '{{.State.Health.Status}}' "$RUN-clamav$pg")" = healthy ]; }
  wait_for 450 ClamAV clamav_healthy || { docker logs --tail 50 "$RUN-clamav$pg"; return 1; }
  # over TCP: the set-up server of a new volume listens on the socket only
  wait_for 90 Postgres docker exec "$db" pg_isready -h 127.0.0.1 -U postgres -d app

  docker exec -i "$db" psql -U postgres -d app -v ON_ERROR_STOP=1 -q -f - <docker/postgres/init/01-roles.sql
  run_container "bouncer$pg" --network "$net" -p "$API_BOUNCER:6432" \
    -v "$(host_path "$ROOT/docker/pgbouncer/pgbouncer.ini"):/etc/pgbouncer/pgbouncer.ini:ro" \
    -v "$(host_path "$ROOT/docker/pgbouncer/userlist.txt"):/etc/pgbouncer/userlist.txt:ro" \
    --entrypoint pgbouncer edoburu/pgbouncer:v1.26.2-p0 /etc/pgbouncer/pgbouncer.ini
  wait_for 30 PgBouncer docker exec "$RUN-bouncer$pg" pg_isready -h 127.0.0.1 -p 6432

  export MIGRATOR_DATABASE_URL="postgres://app_owner:dev@$host:$API_PG/app"
  export ADMIN_DATABASE_URL="postgres://postgres:dev@$host:$API_PG/app"
  export SMTP_URL="smtp://$host:$API_SMTP" MAILPIT_API_URL="http://$host:$API_MAILUI"
  export JOBS_SCHEMA=pgboss_e2e
  export S3_ENDPOINT="http://$host:$API_MINIO" S3_SECOND_ENDPOINT="http://$host:$API_MINIO2"
  export CLAMD_HOST="$host" CLAMD_PORT="$API_CLAMD"

  pnpm --filter @assettracker/api migrate
  pnpm --filter @assettracker/api migrate
  pnpm --filter @assettracker/api schema:lint
  if [ "$pg" = 18 ]; then
    pnpm --filter @assettracker/api db:pull
    git diff --exit-code -- apps/api/prisma/schema.prisma
  fi

  local direct="postgres://app_user:dev@$host:$API_PG/app" pooled="postgres://app_user:dev@$host:$API_BOUNCER/app"
  rm -f apps/api/e2e-direct.json apps/api/e2e-pooled.json
  ISOLATION_MODE=direct DATABASE_URL="$direct" \
    OPERATOR_DATABASE_URL="postgres://app_operator:dev@$host:$API_PG/app" \
    IDENTITY_DATABASE_URL="postgres://app_identity:dev@$host:$API_PG/app" \
    RETENTION_DATABASE_URL="postgres://app_retention:dev@$host:$API_PG/app" \
    pnpm --filter @assettracker/api test:e2e --reporter=default --reporter=json --outputFile.json=e2e-direct.json
  ISOLATION_MODE=pooled DATABASE_URL="$pooled" \
    OPERATOR_DATABASE_URL="postgres://app_operator:dev@$host:$API_BOUNCER/app" \
    IDENTITY_DATABASE_URL="postgres://app_identity:dev@$host:$API_BOUNCER/app" \
    RETENTION_DATABASE_URL="postgres://app_retention:dev@$host:$API_BOUNCER/app" \
    POOLED_ONE_URL="postgres://app_user:dev@$host:$API_BOUNCER/app_one" \
    pnpm --filter @assettracker/api test:e2e --reporter=default --reporter=json --outputFile.json=e2e-pooled.json
  node scripts/ci/assert-no-skips.mjs apps/api/e2e-direct.json apps/api/e2e-pooled.json

  local n
  n="$(docker exec "$db" psql -U postgres -d app -At -c "select count(*) from information_schema.schemata where schema_name = 'pgboss_e2e'" | tr -d '\r')"
  test "$n" = 1

  local i
  for i in 1 2; do
    DATABASE_URL="$pooled" IDENTITY_DATABASE_URL="postgres://app_identity:dev@$host:$API_BOUNCER/app" \
      pnpm --filter @assettracker/api cli tenant:create --name "CI Corp" --admin-email admin@ci.example
  done
  for i in 1 2; do
    DATABASE_URL="$pooled" IDENTITY_DATABASE_URL="postgres://app_identity:dev@$host:$API_BOUNCER/app" \
      pnpm --filter @assettracker/api seed
  done

  # free the ports for the next Postgres version (cleanup would do it too)
  docker rm -f -v "$RUN-pg$pg" "$RUN-mail$pg" "$RUN-minio$pg" "$RUN-minio2$pg" "$RUN-clamav$pg" "$RUN-bouncer$pg" >/dev/null
  docker network rm "$net" >/dev/null
}
stage_api_e2e_pg16() { api_e2e 16; }
stage_api_e2e_pg18() { api_e2e 18; }

stage_mobile() {
  pnpm --filter "@assettracker/mobile^..." run build
  pnpm --filter @assettracker/mobile typecheck
  pnpm --filter @assettracker/mobile lint
  pnpm --filter @assettracker/mobile test --ci
  pnpm --filter @assettracker/mobile check:react
  pnpm --filter @assettracker/mobile check:expo-go
  (cd apps/mobile && node ../../scripts/ci/expo-versions.mjs)
  (cd apps/mobile && npx expo export --platform android --platform ios --output-dir dist-export)
}

stage_image() {
  docker build -f apps/api/Dockerfile --target runtime --no-cache-filter runtime \
    --build-arg "GIT_SHA=$(git rev-parse HEAD)" -t "$API_IMAGE_LOCAL" .
}

need_image() {
  docker image inspect "$API_IMAGE_LOCAL" >/dev/null 2>&1 || { echo "run the stage 'image' first" >&2; return 1; }
}

# host ports and addresses of a compose stack of ours (same variables as docker-compose.yml)
stack_env() {
  export API_IMAGE="$API_IMAGE_LOCAL" API_PORT=$ST_API POSTGRES_PORT=$ST_PG PGBOUNCER_PORT=$ST_BOUNCER
  export MAILPIT_SMTP_PORT=$ST_SMTP MAILPIT_UI_PORT=$ST_MAILUI MINIO_PORT=$ST_MINIO MINIO_CONSOLE_PORT=$ST_CONSOLE
  export CLAMD_PORT=$ST_CLAMD WEB_BASE_URL="http://localhost:$ST_WEB" SITE_URL="http://localhost:$ST_SITE"
}

stage_compose_smoke() {
  need_image
  stack_env
  echo "$RUN-smoke" >>"$PROJECTS"
  BUILD_IMAGE=0 COMPOSE_PROJECT="$RUN-smoke" scripts/ci/compose-smoke.sh
}

stage_web_e2e_real() {
  need_image
  stack_env
  local project="$RUN-e2e"
  pnpm turbo run build --filter=@assettracker/web...
  echo "$project" >>"$PROJECTS"
  docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$project" up -d
  if ! wait_for 180 "the api" curl -fsS "http://127.0.0.1:$ST_API/readyz"; then
    docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$project" ps -a
    return 1
  fi
  pnpm --filter @assettracker/web exec playwright install chromium
  if ! E2E_PORT=$PW_REAL E2E_API_URL="http://localhost:$ST_API" E2E_MAILPIT_URL="http://localhost:$ST_MAILUI" \
    E2E_FILES_ORIGIN="http://localhost:$ST_MINIO" pnpm --filter @assettracker/web test:e2e:real; then
    docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$project" logs --no-color --tail=200
    return 1
  fi
  docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$project" down -v --remove-orphans
}

stage_image_scan() {
  need_image
  local trivy="aquasec/trivy:0.76.2" out="$ROOT/sbom" dir
  docker save "$API_IMAGE_LOCAL" -o "$(host_path "$WORK/api-image.tar")"
  mkdir -p "$out"
  dir="$(host_path "$WORK")"
  echo "$RUN-trivy" >>"$STARTED"
  docker run --rm --name "$RUN-trivy" -v "$dir:/work:ro" -v "$(host_path "$out"):/out" -v atfull-trivy-cache:/root/.cache \
    "$trivy" image --quiet --input /work/api-image.tar --format cyclonedx --output /out/api-image.cdx.json
  docker run --rm --name "$RUN-trivy" -v "$dir:/work:ro" -v "$(host_path "$ROOT/.github/security"):/sec:ro" \
    -v atfull-trivy-cache:/root/.cache "$trivy" image --input /work/api-image.tar \
    --severity HIGH,CRITICAL --ignore-unfixed --ignorefile /sec/trivy-ignore.yaml --exit-code 1 --format table
}

# ---------------------------------------------------------------- run

if [ "${1:-}" = "--list" ]; then
  printf '%s\n' "${ALL_STAGES[@]}"
  exit 0
fi
if [ $# -gt 0 ]; then WANTED=("$@"); else WANTED=("${ALL_STAGES[@]}"); fi
for stage in "${WANTED[@]}"; do
  case " ${ALL_STAGES[*]} " in
    *" $stage "*) ;;
    *) echo "unknown stage: $stage (see --list)" >&2; exit 2 ;;
  esac
done
STAGES=("${WANTED[@]}")

for stage in "${STAGES[@]}"; do
  log "stage $stage"
  started=$(date +%s)
  # A subshell with its own `set -e` (bash ignores it inside an `if`); containers it starts are recorded in files.
  set +e
  (
    set -e
    "stage_${stage//-/_}"
  )
  rc=$?
  set -e
  if [ "$rc" -ne 0 ]; then
    FAILED="$stage"
    exit "$rc"
  fi
  PASSED+=("$stage")
  log "stage $stage: PASS ($(($(date +%s) - started)) s)"
done
