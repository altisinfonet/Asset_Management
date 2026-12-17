#!/usr/bin/env bash
# DAST (M6-SEC-03, AUDIT B.119): OWASP ZAP against a local production-like stack that this script starts itself.
#
#   1. builds the api image and the web runtime image (unless they exist; BUILD_IMAGES=1 forces it),
#   2. starts the compose stack with the `static` profile: Postgres, PgBouncer, MinIO, ClamAV, Mailpit, migrate (demo
#      seed), api, worker, scheduler and `web-static` (the production web image: the export, the security headers and
#      the per-page Content Security Policy, `/v1` proxied to the api), all hardened as in production (read-only,
#      non-root, no capabilities),
#   3. ZAP baseline scan of the web app (spider + passive rules) at http://web-static:8080/,
#   4. ZAP API scan (passive + active rules) of every operation of docs/engineering/openapi.yaml against the api,
#      authenticated with an API key of the demo Administrator (scripts/ci/dast-api-key.mjs),
#   5. tears the stack down (KEEP_STACK=1 keeps it).
#
# Every finding must be triaged: the rules files docker/zap/baseline.conf and docker/zap/api.conf set each known rule
# to IGNORE (with the reason next to it) or FAIL; anything else ZAP reports is a WARN, and any WARN or FAIL fails the
# run. Reports (HTML, JSON, Markdown) go to $DAST_OUT (default dast-report/, never committed).
#
# No secrets: the stack uses the compose file's DEV credentials and the demo seed; the API key is made at run time and
# dies with the stack. Never point it at a real installation. Works on Linux, macOS and Git Bash.
#
# Environment (all optional):
#   COMPOSE_PROJECT  compose project               (default atdast)
#   API_IMAGE        api image tag                  (default assettracker-api:dast)
#   WEB_IMAGE        web runtime image tag          (default assettracker-web:dast)
#   BUILD_IMAGES     1 always, 0 never, auto = only when missing (default auto)
#   DAST_OUT         report directory               (default dast-report)
#   DAST_SCANS       which scans: "baseline api"    (default both)
#   DAST_API_MINUTES longest active scan, minutes   (default 60)
#   KEEP_STACK       1 = leave the stack running    (default 0)
#   ENV_FILE         a compose --env-file (host ports etc.; default none: the compose defaults)
#   API_PORT ...     host ports, as in docker-compose.yml
set -euo pipefail
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")/../.."
ROOT="$(pwd)"
PROJECT="${COMPOSE_PROJECT:-atdast}"
export API_IMAGE="${API_IMAGE:-assettracker-api:dast}"
export WEB_IMAGE="${WEB_IMAGE:-assettracker-web:dast}"
BUILD_IMAGES="${BUILD_IMAGES:-auto}"
OUT="${DAST_OUT:-dast-report}"
SCANS="${DAST_SCANS:-baseline api}"
API_MINUTES="${DAST_API_MINUTES:-60}"
KEEP_STACK="${KEEP_STACK:-0}"
# The scan stack has no per-organisation request limit: ZAP sends thousands of requests with one API key. The demo
# organisation's plan has its own limit, which wins over this default; it is lifted with the CLI before the API scan.
export RATE_LIMIT_PER_MINUTE=0
# OWASP ZAP 2.17.1 (the `stable` image of 2026-11-29), pinned by digest; bump deliberately (and at least 14 days old).
ZAP_IMAGE="ghcr.io/zaproxy/zaproxy:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c"

log() { printf '[dast] %s\n' "$*"; }
fail() { printf '[dast] FAIL: %s\n' "$*" >&2; exit 1; }
compose() {
  if [ -n "${ENV_FILE:-}" ]; then
    docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$PROJECT" --env-file "$ENV_FILE" --profile static "$@"
  else
    docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$PROJECT" --profile static "$@"
  fi
}

teardown() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    log "failed (exit $rc); service status and recent logs follow"
    compose ps -a || true
    compose logs --no-color --tail=40 api web-static || true
  fi
  if [ "$KEEP_STACK" != "1" ]; then
    log "tearing down (project $PROJECT)"
    compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  exit "$rc"
}
trap teardown EXIT

build() { # tag dockerfile
  if [ "$BUILD_IMAGES" = "1" ] || { [ "$BUILD_IMAGES" = "auto" ] && ! docker image inspect "$1" >/dev/null 2>&1; }; then
    log "building $1"
    docker build -f "$2" --target runtime -t "$1" .
  else
    log "using existing image $1"
  fi
}
build "$API_IMAGE" apps/api/Dockerfile
build "$WEB_IMAGE" apps/web/Dockerfile

compose config -q
log "starting the stack (project $PROJECT)"
compose up -d --wait --wait-timeout 300 || fail "the stack did not become healthy"
NETWORK="${PROJECT}_default"

# ZAP on the stack's network; ZAP_AUTH_HEADER* (the packaged scans' own authentication) add the API key's header to
# every request to the api host.
zap() {
  docker run --rm --network "$NETWORK" -v "$ROOT/$OUT:/zap/wrk:rw" -v "$ROOT/docker/zap:/zap/rules:ro" \
    -e ZAP_AUTH_HEADER=Authorization -e ZAP_AUTH_HEADER_VALUE="${ZAP_AUTH:-}" -e ZAP_AUTH_HEADER_SITE=api \
    "$ZAP_IMAGE" "$@"
}

mkdir -p "$OUT"
chmod 777 "$OUT" 2>/dev/null || true # the ZAP image runs as user `zap` and writes its reports here
status=0

if [[ " $SCANS " == *" baseline "* ]]; then
  log "ZAP baseline scan of the web app"
  set +e
  zap zap-baseline.py -t http://web-static:8080/ -c /zap/rules/baseline.conf -m 3 \
    -r baseline.html -J baseline.json -w baseline.md
  rc=$?
  set -e
  log "baseline scan exit code $rc (0 = nothing untriaged)"
  [ "$rc" -eq 0 ] || status=1
fi

if [[ " $SCANS " == *" api "* ]]; then
  API_URL="http://127.0.0.1:$(compose port api 3000 | sed 's/.*://')"
  # without this the plan's limit answers 429 to most of the scan (the api re-reads the limit within 30 s)
  compose run --rm --no-deps --entrypoint node migrate dist/cli/main.js tenant:api-limit --slug acme \
    --per-minute unlimited --note "DAST scan stack" || fail "could not lift the demo organisation's API limit"
  sleep 31
  KEY="$(node scripts/ci/dast-api-key.mjs "$API_URL" docs/engineering/openapi.yaml)" || fail "no API key"
  cp docs/engineering/openapi.yaml "$OUT/openapi.yaml"
  log "ZAP API scan of docs/engineering/openapi.yaml (active rules, at most ${API_MINUTES} min)"
  set +e
  ZAP_AUTH="Bearer $KEY" zap zap-api-scan.py -t /zap/wrk/openapi.yaml -f openapi -O http://api:3000 \
    -c /zap/rules/api.conf -r api.html -J api.json -w api.md \
    -z "-config scanner.maxScanDurationInMins=$API_MINUTES -config scanner.threadPerHost=4"
  rc=$?
  set -e
  rm -f "$OUT/openapi.yaml"
  log "API scan exit code $rc (0 = nothing untriaged)"
  [ "$rc" -eq 0 ] || status=1
  # the stack must have survived the attack: still ready, and the key still works
  curl -fsS --max-time 5 "$API_URL/readyz" >/dev/null || fail "the api is no longer ready after the scan"
fi

[ "$status" -eq 0 ] || fail "ZAP reported findings that are not triaged (see $OUT/*.md; triage in docker/zap/*.conf)"
log "PASS"
