#!/usr/bin/env bash
# Upgrade test (M4-REL-03, ED-64): the PREVIOUS release's code against the NEW schema, which is what a rolling deploy
# runs for a while (old tasks keep serving after `migrate` applied the new migrations).
#
#   1. start the data plane (postgres, pgbouncer, mailpit, minio) of this checkout's compose file;
#   2. migrate and demo-seed with the previous release's image (FROM_REF, default: the newest v* tag), start its api,
#      worker and scheduler, and run the custody smoke against it (baseline: the test itself works);
#   3. apply this checkout's migrations with the new image (no seed) while the old roles keep running;
#   4. the custody smoke against the OLD api that kept running, then against a restarted OLD api (a task started
#      during the rollout), and the old worker and scheduler still healthy;
#   5. replace the roles with the new image and run the smoke once more (data written by the old code on the new
#      schema, read by the new code);
#   6. tear everything down (docker compose down -v), also on failure.
# The smoke (scripts/ci/upgrade-smoke.mjs): /readyz, /v1/health, sign in (demo Asset Manager), list assets, check one
# out to a person and in again.
#
#   scripts/ci/upgrade-test.sh
#   COMPOSE_PROJECT=atrel ENV_FILE=/path/to/ports.env scripts/ci/upgrade-test.sh
#
# Environment (all optional):
#   FROM_REF          release to upgrade from             (default: newest tag matching v*)
#   COMPOSE_PROJECT   compose project name                 (default: atupgrade)
#   ENV_FILE          env file passed to compose (--env-file): host ports such as API_PORT, POSTGRES_PORT, ...
#   OLD_IMAGE         image of FROM_REF                    (default: assettracker-api:upgrade-<FROM_REF>; built from
#                                                           `git archive FROM_REF` when missing)
#   NEW_IMAGE         image of this checkout               (default: assettracker-api:ci; built when missing)
#   READY_TIMEOUT     seconds to wait for /readyz          (default: 180)
# Exit code: 0 when the previous release works against the new schema; 1 when a step failed (the failing steps are
# listed at the end). Works on Linux, macOS and Git Bash.
set -euo pipefail

# Git Bash on Windows rewrites paths in docker arguments; harmless elsewhere.
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")/../.."
PROJECT="${COMPOSE_PROJECT:-atupgrade}"
ENV_FILE="${ENV_FILE:-}"
FROM_REF="${FROM_REF:-$(git tag --list 'v*' --sort=-v:refname | head -n1)}"
[ -n "$FROM_REF" ] || { echo "[upgrade] no release tag found: fetch the tags (git fetch --tags) or set FROM_REF" >&2; exit 2; }
OLD_IMAGE="${OLD_IMAGE:-assettracker-api:upgrade-${FROM_REF}}"
NEW_IMAGE="${NEW_IMAGE:-assettracker-api:ci}"
READY_TIMEOUT="${READY_TIMEOUT:-180}"
API_PORT="${API_PORT:-}"
if [ -z "$API_PORT" ] && [ -n "$ENV_FILE" ]; then API_PORT="$(sed -n 's/^API_PORT=//p' "$ENV_FILE" | tail -n1)"; fi
BASE_URL="http://127.0.0.1:${API_PORT:-3000}"
# Git Bash: docker (a Windows program) needs a Windows path for the env file.
if [ -n "$ENV_FILE" ] && command -v cygpath >/dev/null 2>&1; then ENV_FILE="$(cygpath -m "$ENV_FILE")"; fi

log() { printf '[upgrade] %s\n' "$*"; }
compose() {
  if [ -n "$ENV_FILE" ]; then
    docker compose -f docker-compose.yml -f docker/compose.ci.yml --env-file "$ENV_FILE" -p "$PROJECT" "$@"
  else
    docker compose -f docker-compose.yml -f docker/compose.ci.yml -p "$PROJECT" "$@"
  fi
}
old() { API_IMAGE="$OLD_IMAGE" compose "$@"; }
new() { API_IMAGE="$NEW_IMAGE" compose "$@"; }

FAILED=()
teardown() {
  local rc=$?
  if [ "$rc" -ne 0 ] || [ "${#FAILED[@]}" -ne 0 ]; then
    log "service status and recent logs follow"
    compose ps -a || true
    compose logs --no-color --tail=40 api worker scheduler migrate || true
  fi
  log "tearing down (project $PROJECT)"
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  [ -n "${TMP_SRC:-}" ] && rm -rf "$TMP_SRC"
  exit "$rc"
}
trap teardown EXIT

wait_ready() {
  local deadline=$(( $(date +%s) + READY_TIMEOUT ))
  until curl -fsS --max-time 3 "$BASE_URL/readyz" >/dev/null 2>&1; do
    if [ "$(date +%s)" -ge "$deadline" ]; then log "/readyz did not become ready within ${READY_TIMEOUT}s"; return 1; fi
    sleep 2
  done
}
healthy() {
  local role="$1" deadline=$(( $(date +%s) + 90 ))
  until [ "$(compose ps --format '{{.Health}}' "$role" 2>/dev/null)" = "healthy" ]; do
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep 2
  done
}
check() { # check <description> <command...>: runs it, records a failure, never stops the script
  local what="$1"; shift
  if "$@"; then log "OK   $what"; else log "FAIL $what"; FAILED+=("$what"); fi
}

# 1. Images: the previous release's from its git tree, this checkout's like the compose smoke.
if ! docker image inspect "$OLD_IMAGE" >/dev/null 2>&1; then
  log "building $OLD_IMAGE from $FROM_REF (git archive)"
  TMP_SRC="$(mktemp -d)"
  git archive "$FROM_REF" | tar -x -C "$TMP_SRC"
  ctx="$TMP_SRC"
  if command -v cygpath >/dev/null 2>&1; then ctx="$(cygpath -m "$TMP_SRC")"; fi
  docker build -f "$ctx/apps/api/Dockerfile" --target runtime --build-arg "GIT_SHA=$FROM_REF" -t "$OLD_IMAGE" "$ctx"
else
  log "using existing image $OLD_IMAGE"
fi
if ! docker image inspect "$NEW_IMAGE" >/dev/null 2>&1; then
  log "building $NEW_IMAGE (this checkout)"
  docker build -f apps/api/Dockerfile --target runtime --build-arg "GIT_SHA=${GIT_SHA:-upgrade}" -t "$NEW_IMAGE" .
fi

# 2. The previous release on its own schema.
compose config -q
log "data plane up (project $PROJECT, api on $BASE_URL)"
compose up -d postgres pgbouncer mailpit minio
log "migrate + demo seed with $FROM_REF"
old run --rm migrate
old up -d --no-deps api worker scheduler
wait_ready
if ! node scripts/ci/upgrade-smoke.mjs "$BASE_URL" "$FROM_REF api, $FROM_REF schema (baseline)"; then
  log "the baseline failed: the previous release does not pass the smoke on its own schema, so the test proves nothing"
  exit 1
fi

# 3. The new migrations, applied while the old roles keep running (the rolling deploy's first step).
before="$(compose exec -T postgres psql -U postgres -d app -Atc 'select count(*) from public.schema_migrations')"
log "migrate with this checkout (no seed) while $FROM_REF keeps serving"
new run --rm -e SEED_DEMO_DATA=false migrate
after="$(compose exec -T postgres psql -U postgres -d app -Atc 'select count(*) from public.schema_migrations')"
log "migrations applied by the upgrade: $((after - before)) ($before -> $after)"
compose up pgbouncer-reload >/dev/null 2>&1 || true

# 4. The previous release against the new schema.
check "$FROM_REF api that kept running, new schema" node scripts/ci/upgrade-smoke.mjs "$BASE_URL" "$FROM_REF api (kept running), new schema"
old restart api >/dev/null
check "$FROM_REF api restarted on the new schema (ready)" wait_ready
check "$FROM_REF api restarted, new schema" node scripts/ci/upgrade-smoke.mjs "$BASE_URL" "$FROM_REF api (restarted), new schema"
old restart worker scheduler >/dev/null
check "$FROM_REF worker healthy on the new schema" healthy worker
check "$FROM_REF scheduler healthy on the new schema" healthy scheduler
if [ "${#FAILED[@]}" -ne 0 ]; then
  # The old api is about to be replaced: keep the errors it logged for the report.
  log "errors logged by the $FROM_REF roles on the new schema:"
  compose logs --no-color api worker scheduler 2>/dev/null | grep -E '"level":(50|60)|permission denied|error' | tail -n 20 || true
fi

# 5. The rollout completes: the new roles on the upgraded database.
new up -d --no-deps --force-recreate api worker scheduler
check "new api ready" wait_ready
check "new api, new schema (after the old code wrote to it)" node scripts/ci/upgrade-smoke.mjs "$BASE_URL" "new api, new schema"

if [ "${#FAILED[@]}" -ne 0 ]; then
  log "FAILED: ${#FAILED[@]} step(s):"
  for f in "${FAILED[@]}"; do log "  - $f"; done
  exit 1
fi
log "PASS: $FROM_REF works against the schema of this checkout"
