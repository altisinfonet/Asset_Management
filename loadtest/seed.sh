#!/usr/bin/env bash
# Seeds the load-test dataset (M6-MON-04) into the RUNNING atload stack (loadtest/run.sh up):
#
#   1. LOAD_TENANTS small organisations `lt-0001` ... through the demo seed's code path (loadtest/seed/seed-tenants.mjs):
#      about 200 assets, people, locations, licences, loaners and four logins each;
#   2. the size tiers, topped up with scripts/ci/perf-seed.sh (one INSERT .. SELECT per organisation):
#        XL: the first LOAD_XL organisations to LOAD_XL_ASSETS assets each, with the M5 data model (licences, a year
#            of audit log and history, webhook deliveries)
#        L : the next LOAD_L organisations to LOAD_L_ASSETS
#        M : the next LOAD_M organisations to LOAD_M_ASSETS
#        the rest stay small (the demo seed's 200);
#   3. loadtest/.state/tenants.json: per organisation the ids the k6 scripts use (asset ids and tags to scan and read,
#      assets free to check out, people, a search word), read straight from the database.
#
# The password of every load login is generated here (or taken from LOAD_PASSWORD) and kept in
# loadtest/.state/password (git-ignored). Nothing secret is written to the repository.
#
#   loadtest/seed.sh                                    # 400 organisations, ~1.9M assets (about 25-40 minutes)
#   LOAD_TENANTS=40 LOAD_XL=1 LOAD_XL_ASSETS=20000 LOAD_L=2 LOAD_M=5 loadtest/seed.sh   # the smoke size
#
# Idempotent: organisations and assets are topped up, never duplicated.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

PROJECT="${COMPOSE_PROJECT:-atload}"
ENV_FILE="${LOAD_ENV_FILE:-loadtest/stack.env}"
TENANTS="${LOAD_TENANTS:-400}"
XL="${LOAD_XL:-3}"
XL_ASSETS="${LOAD_XL_ASSETS:-400000}"
L="${LOAD_L:-15}"
L_ASSETS="${LOAD_L_ASSETS:-25000}"
M="${LOAD_M:-60}"
M_ASSETS="${LOAD_M_ASSETS:-2500}"
CONC="${LOAD_CONCURRENCY:-4}"
STATE=loadtest/.state
mkdir -p "$STATE"

compose() {
  docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f docker-compose.yml -f docker/compose.ci.yml \
    -f loadtest/compose.loadtest.yml "$@"
}
psql_() { compose exec -T postgres psql -U postgres -d app -v ON_ERROR_STOP=1 -X -q "$@"; }
log() { printf '[seed] %s\n' "$*"; }
slug() { printf 'lt-%04d' "$1"; }

if [ -n "${LOAD_PASSWORD:-}" ]; then
  printf '%s' "$LOAD_PASSWORD" > "$STATE/password"
elif [ ! -s "$STATE/password" ]; then
  node -e 'process.stdout.write(require("crypto").randomBytes(18).toString("base64url"))' > "$STATE/password"
fi
PASSWORD="$(cat "$STATE/password")"

# Host path of the seed script for the bind mount (Git Bash on Windows needs the E:/... form).
HOST_SEED="$(cd loadtest/seed && (pwd -W 2>/dev/null || pwd))"

log "1/3 $TENANTS organisations through the demo seed (concurrency $CONC)"
t0=$(date +%s)
compose run --rm --no-deps -T -v "$HOST_SEED:/loadtest:ro" --entrypoint node \
  -e LOAD_TENANTS="$TENANTS" -e LOAD_PASSWORD="$PASSWORD" -e LOAD_CONCURRENCY="$CONC" -e LOG_LEVEL=warn \
  migrate /loadtest/seed-tenants.mjs
log "organisations: $(( $(date +%s) - t0 )) s"

tier() { # first count assets m5
  local first=$1 count=$2 assets=$3 m5=$4 list="" i
  [ "$count" -gt 0 ] || return 0
  for ((i = first; i < first + count; i++)); do list="$list $(slug "$i")"; done
  log "tier: $count organisations to $assets assets (M5 data model: $m5)"
  COMPOSE_PROJECT="$PROJECT" PERF_TENANTS="$list" PERF_ASSETS="$assets" PERF_M5="$m5" \
    PERF_LICENSES="${LOAD_XL_LICENSES:-2000}" PERF_AUDIT="${LOAD_XL_AUDIT:-300000}" \
    PERF_HISTORY="${LOAD_XL_HISTORY:-200000}" PERF_DELIVERIES="${LOAD_XL_DELIVERIES:-20000}" \
    scripts/ci/perf-seed.sh | grep -v ': [0-9]* perf assets$' || true
}
log "2/3 size tiers"
t0=$(date +%s)
tier 1 "$XL" "$XL_ASSETS" 1
tier $((1 + XL)) "$L" "$L_ASSETS" 0
tier $((1 + XL + L)) "$M" "$M_ASSETS" 0
log "tiers: $(( $(date +%s) - t0 )) s"

log "3/3 $STATE/tenants.json"
psql_ -At > "$STATE/tenants.json" <<SQL
with t as (
  select d.tenant_id, d.slug,
         case when n <= $XL then 'XL' when n <= $XL + $L then 'L' when n <= $XL + $L + $M then 'M' else 'S' end as tier
    from identity.tenant_directory d
    cross join lateral (select substr(d.slug, 4)::int as n) x
   where d.slug ~ '^lt-[0-9]{4}$' and substr(d.slug, 4)::int <= $TENANTS
)
select json_agg(json_build_object(
  'slug', t.slug, 'tier', t.tier,
  'assets', (select json_agg(json_build_array(a.id, a.asset_tag)) from (
       select id, asset_tag from app.asset
        where tenant_id = t.tenant_id and archived_at is null
        order by md5(id::text) limit 40) a),
  'free', (select json_agg(a.id) from (
       select a.id from app.asset a join app.status_label s on s.tenant_id = a.tenant_id and s.id = a.status_id
        where a.tenant_id = t.tenant_id and a.archived_at is null and s.state_type = 'deployable'
          and a.parent_asset_id is null
          and not exists (select 1 from app.assignment x where x.tenant_id = a.tenant_id and x.asset_id = a.id
                                                          and x.checked_in_at is null)
          and not exists (select 1 from app.loaner_pool_member p where p.tenant_id = a.tenant_id and p.asset_id = a.id)
        order by a.asset_tag limit 24) a),
  'people', (select json_agg(p.id) from (
       select id from app.person where tenant_id = t.tenant_id and archived_at is null order by id limit 8) p)
) order by t.slug)
from t;
SQL
log "tenants.json: $(wc -c < "$STATE/tenants.json") bytes"
psql_ -At -c "select 'assets total: ' || count(*) from app.asset" \
  -c "select 'organisations: ' || count(*) from app.tenant" \
  -c "select 'database size: ' || pg_size_pretty(pg_database_size('app'))"
