#!/usr/bin/env bash
# Load-test SMOKE (M6-MON-04): the whole load test in small, in a few minutes, on demand (the "Load test smoke"
# workflow, or locally). Proves the harness still works against the current code and catches a gross regression;
# it is NOT the capacity measurement (that is loadtest/run.sh with the full seed, docs/engineering/capacity.md).
#
#   loadtest/smoke.sh                      # build the image if missing, up, seed small, run, check, tear down
#   KEEP_STACK=1 loadtest/smoke.sh         # leave the stack running afterwards
#
# Size: 20 organisations (one of 20,000 assets, two of 5,000, five of 1,000; about 55,000 assets), the request mix
# at SMOKE_RPS (default 30) for SMOKE_DURATION (default 60s), then sign-ins at 5 a second for 30 s next to reads.
# Fails when any request kind has more than 1% errors or a p95 above SMOKE_MAX_P95_MS (default 2000).
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

export COMPOSE_PROJECT="${COMPOSE_PROJECT:-atload}"
ENV_FILE="${LOAD_ENV_FILE:-loadtest/stack.env}"
set -a; . "$ENV_FILE"; set +a
RPS="${SMOKE_RPS:-30}"
DUR="${SMOKE_DURATION:-60s}"
MAX_P95="${SMOKE_MAX_P95_MS:-2000}"
KEEP_STACK="${KEEP_STACK:-0}"

teardown() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    docker compose -p "$COMPOSE_PROJECT" logs --no-color --tail=40 api worker 2>/dev/null || true
  fi
  if [ "$rc" -ne 0 ] || [ "$KEEP_STACK" != "1" ]; then loadtest/run.sh down >/dev/null 2>&1 || true; fi
  exit "$rc"
}
trap teardown EXIT

if ! docker image inspect "$API_IMAGE" >/dev/null 2>&1; then loadtest/run.sh build; fi
loadtest/run.sh up
LOAD_TENANTS=20 LOAD_XL=1 LOAD_XL_ASSETS=20000 LOAD_L=2 LOAD_L_ASSETS=5000 LOAD_M=5 LOAD_M_ASSETS=1000 \
  LOAD_XL_LICENSES=200 LOAD_XL_AUDIT=20000 LOAD_XL_HISTORY=20000 LOAD_XL_DELIVERIES=2000 loadtest/seed.sh
loadtest/run.sh mix "$RPS" "$DUR"
READ_RPS=10 loadtest/run.sh logins 5 30s
node loadtest/summarize.mjs "mix-${RPS}rps" logins-5ps

node - "$MAX_P95" "loadtest/results/raw/mix-${RPS}rps.json" loadtest/results/raw/logins-5ps.json <<'EOF'
const [max, ...files] = process.argv.slice(2);
const bad = [];
for (const f of files) {
  const j = JSON.parse(require('fs').readFileSync(f, 'utf8'));
  for (const [name, r] of Object.entries(j.rows)) {
    if (r.errorRate > 1) bad.push(`${f}: ${name} errors ${r.errorRate}%`);
    if (r.p95 > Number(max)) bad.push(`${f}: ${name} p95 ${r.p95} ms > ${max} ms`);
  }
}
if (bad.length) { console.error('[smoke] FAIL\n' + bad.join('\n')); process.exit(1); }
console.log('[smoke] PASS');
EOF
