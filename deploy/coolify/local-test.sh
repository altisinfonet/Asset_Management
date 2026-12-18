#!/usr/bin/env bash
# The production compose file on THIS machine (ED-97): deploy/coolify/docker-compose.yml with the local stand-ins of
# compose.local.yml (PostgreSQL for the managed database, MinIO for R2, Mailpit for SMTP, Traefik for Coolify's proxy),
# fake domains reached with curl --resolve (no hosts file), then deploy/coolify/smoke.sh and the container checks.
#
#   deploy/coolify/local-test.sh            build, start, check, stop and delete the stack (volumes too)
#   KEEP=1 deploy/coolify/local-test.sh     leave it running (stop: docker compose -p atcoolify down -v)
#   REMOVE_IMAGES=1 ...                     also delete the four images it built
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
POSTGRES_HOST=postgres
POSTGRES_PORT=5432
POSTGRES_DB=app
POSTGRES_SSLMODE=disable
PGBOUNCER_SERVER_TLS_SSLMODE=disable
LOCAL_PG_SUPERUSER_PASSWORD=$(hex 16)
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
S3_BUCKET=assettracker-files
S3_ACCESS_KEY_ID=at$(hex 8)
S3_SECRET_ACCESS_KEY=$(hex 20)
S3_CREATE_BUCKET=true
SMTP_URL=smtp://mailpit:1025
MAIL_FROM=Asset Tracker <no-reply@at.test>
SIGNUP_ENABLED=true
IMAGE_NAMESPACE=$PROJECT
IMAGE_TAG=local
SOURCE_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo local)
LOCAL_HTTPS_PORT=$HTTPS_PORT
LOCAL_HTTP_PORT=$HTTP_PORT
LOCAL_MINIO_PORT=$MINIO_PORT
LOCAL_MAILPIT_UI_PORT=$MAILPIT_PORT
EOF

PROD=(-f deploy/coolify/docker-compose.yml)
LOCAL=(-f deploy/coolify/docker-compose.yml -f deploy/coolify/compose.local.yml)
compose() { docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${LOCAL[@]}" "$@"; }
cleanup() {
  if [ "${KEEP:-0}" != 1 ]; then
    compose down -v --remove-orphans >/dev/null 2>&1 || true
    if [ "${REMOVE_IMAGES:-0}" = 1 ]; then
      docker image rm "$PROJECT/api:local" "$PROJECT/web:local" "$PROJECT/site:local" "$PROJECT/docs:local" >/dev/null 2>&1 || true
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

echo "== the production file alone"
docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${PROD[@]}" config -q && ok "docker compose config is valid"
config="$(docker compose -p "$PROJECT" --env-file "$ENV_FILE" "${PROD[@]}" config)"
if printf '%s\n' "$config" | grep -qE '^\s+ports:|published:'; then bad "the production file publishes a port"; else ok "no port is published"; fi
n="$(printf '%s\n' "$config" | grep -c 'traefik.http.routers.at-[a-z]*.rule' || true)"
[ "$n" = 5 ] && ok "five Traefik routers (api, app, http redirect, site, docs)" || bad "$n Traefik routers"

echo "== build (api once, web, site, docs)"
compose build migrate web site docs

echo "== start"
compose up -d --no-build --wait --wait-timeout 900

echo "== containers"
for svc in pgbouncer migrate api worker scheduler web site docs; do
  cid="$(compose ps -a -q "$svc")"
  got="$(docker inspect -f '{{.Config.User}}|{{.HostConfig.ReadonlyRootfs}}|{{.HostConfig.CapDrop}}|{{.HostConfig.SecurityOpt}}' "$cid")"
  user="${got%%|*}"
  if [ -n "$user" ] && [ "$user" != root ] && [ "$user" != 0 ] && [[ "$got" == *"|true|[ALL]|[no-new-privileges:true]" ]]; then
    ok "$svc: user $user, read-only, no capabilities, no-new-privileges"
  else
    bad "$svc: $got"
  fi
done
for svc in api worker scheduler pgbouncer web site docs clamav; do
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

echo "== through the proxy"
APP_DOMAIN=app.at.test SITE_DOMAIN=at.test DOCS_DOMAIN=docs.at.test HTTPS_PORT="$HTTPS_PORT" HTTP_PORT="$HTTP_PORT" \
  RESOLVE_IP=127.0.0.1 INSECURE=1 MAILPIT_URL="http://127.0.0.1:$MAILPIT_PORT" \
  bash deploy/coolify/smoke.sh || FAILED=1

[ "$FAILED" = 0 ] && echo "local test: all checks passed" || {
  echo "local test: FAILED"
  compose ps -a
  exit 1
}
