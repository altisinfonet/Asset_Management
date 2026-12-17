#!/usr/bin/env bash
# Load test runner (M6-MON-04). Everything runs in Docker: the stack (compose project `atload`, ports 420xx), the
# load generator (grafana/k6, pinned by digest, on CPUs of its own) and a sampler of CPU, memory and connections.
#
#   loadtest/run.sh build                 build the api image (runtime target) as $API_IMAGE (atload-api:local)
#   loadtest/run.sh up                    start the imitated 4 vCPU / 8 GB server and wait for /readyz
#   loadtest/run.sh seed                  loadtest/seed.sh (the dataset; sizes in its header)
#   loadtest/run.sh mix <rps> [duration]  the request mix at <rps> requests a second (default 5m)
#   loadtest/run.sh steps <rps...>        the mix at each rate in turn (STEP_DURATION, default 3m), e.g. steps 50 100 200
#   loadtest/run.sh logins <rate> [duration]   sign-ins a second (argon2) while a light read load runs
#   loadtest/run.sh stats                 one sample of docker stats, PgBouncer pools and Postgres connections
#   loadtest/run.sh down                  stop and delete the stack and its volumes (the image stays; `docker rmi`)
#
# Each run writes loadtest/results/raw/<name>.json (k6 summary) and <name>.samples.csv (resources every 5 s);
# `node loadtest/summarize.mjs` turns them into the Markdown table of loadtest/results/summary.md.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

PROJECT="${COMPOSE_PROJECT:-atload}"
ENV_FILE="${LOAD_ENV_FILE:-loadtest/stack.env}"
set -a; . "$ENV_FILE"; set +a
K6_IMAGE="${K6_IMAGE:-grafana/k6:1.3.0@sha256:3ddc8b1a33a2c3d8edc6e99b6a762ae36cba08788463458f5e6a7703e14eb77d}"
K6_CPUS="${K6_CPUS:-8-15}"
RAW=loadtest/results/raw
mkdir -p "$RAW"
HOST_LOADTEST="$(cd loadtest && (pwd -W 2>/dev/null || pwd))"

compose() {
  docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f docker-compose.yml -f docker/compose.ci.yml \
    -f loadtest/compose.loadtest.yml "$@"
}
log() { printf '[load] %s\n' "$*"; }

k6() { # name script [env...]
  local name=$1 script=$2
  shift 2
  local envs=()
  for e in "$@"; do envs+=(-e "$e"); done
  docker run --rm --network "${PROJECT}_default" --cpuset-cpus "$K6_CPUS" \
    -v "$HOST_LOADTEST:/scripts" \
    -e BASE_URL="${LOAD_BASE_URL:-http://api:3000}" -e LOAD_PASSWORD="$(cat loadtest/.state/password)" \
    -e OUT="/scripts/results/raw/$name.json" "${envs[@]}" \
    "$K6_IMAGE" run --quiet "/scripts/k6/$script"
}

sample_once() { # one CSV line: time, per container cpu% and memory, pgbouncer and postgres counts
  local ts stats pools pg app
  ts=$(date +%s)
  local names=("${PROJECT}-postgres-1" "${PROJECT}-api-1" "${PROJECT}-worker-1" "${PROJECT}-pgbouncer-1"
    "${PROJECT}-scheduler-1" "${PROJECT}-clamav-1")
  docker container inspect "${PROJECT}-api2-1" >/dev/null 2>&1 && names+=("${PROJECT}-api2-1")
  stats=$(docker stats --no-stream --format '{{.Name}}={{.CPUPerc}}/{{.MemUsage}}' "${names[@]}" 2>/dev/null | sed 's/ \/ [^/]*$//' | tr '\n' ';' | tr -d ' ')
  pools=$(compose exec -T -e PGPASSWORD=dev postgres psql -h pgbouncer -p 6432 -U pgbouncer_admin -d pgbouncer -At \
    -c 'show pools' 2>/dev/null | awk -F'|' '$1=="app"{printf "%s:cl_active=%s,cl_waiting=%s,sv_active=%s,sv_idle=%s,maxwait=%s;", $2,$3,$4,$7,$10,$14}')
  pg=$(compose exec -T postgres psql -U postgres -d app -At -c \
    "select count(*) filter (where state='active') || ',' || count(*) from pg_stat_activity where backend_type='client backend'" 2>/dev/null)
  app=$(docker exec -i "${PROJECT}-api-1" node --input-type=module - < loadtest/api-metrics.mjs 2>/dev/null || true)
  printf '%s,"%s","%s",%s,"%s"\n' "$ts" "$stats" "$pools" "$pg" "$app"
}

sampler() { # file: samples every 5 s until the k6 run ends (the caller kills it)
  printf 'time,containers,pools,pg_active,pg_total,api\n' > "$1"
  while true; do sample_once >> "$1" || true; sleep 5; done
}

with_sampler() { # name cmd...
  local name=$1
  shift
  sampler "$RAW/$name.samples.csv" &
  local pid=$!
  local rc=0
  "$@" || rc=$?
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  return $rc
}

cmd="${1:-}"
shift || true
case "$cmd" in
  build)
    docker build -f apps/api/Dockerfile --target runtime --build-arg GIT_SHA=loadtest -t "$API_IMAGE" .
    ;;
  up)
    compose up -d
    log "waiting for http://127.0.0.1:$API_PORT/readyz"
    for _ in $(seq 1 90); do
      curl -fsS --max-time 3 "http://127.0.0.1:$API_PORT/readyz" >/dev/null 2>&1 && break
      sleep 2
    done
    curl -fsS "http://127.0.0.1:$API_PORT/readyz" && echo
    compose exec -T postgres psql -U postgres -d postgres -qc 'create extension if not exists pg_stat_statements'  # in the postgres database: the role audit of migrate refuses grants on it in app
    ;;
  seed)
    loadtest/seed.sh
    ;;
  mix)
    rps="${1:-100}"
    dur="${2:-5m}"
    name="mix-${rps}rps"
    log "mix at $rps requests/s for $dur -> $RAW/$name.json"
    compose exec -T postgres psql -U postgres -d postgres -qc 'select pg_stat_statements_reset()' >/dev/null 2>&1 || true
    with_sampler "$name" k6 "$name" mix.js "RPS=$rps" "DURATION=$dur" ${SESSIONS:+"SESSIONS=$SESSIONS"}
    compose exec -T postgres psql -U postgres -d postgres -At -F ' | ' -c \
      "select round(total_exec_time)::int as ms_total, calls, round(mean_exec_time::numeric, 2) as ms_mean,
              left(regexp_replace(query, '\s+', ' ', 'g'), 140)
         from pg_stat_statements order by total_exec_time desc limit 15" > "$RAW/$name.top-sql.txt" 2>/dev/null || true
    ;;
  steps)
    for rps in "$@"; do "$0" mix "$rps" "${STEP_DURATION:-3m}" || true; done
    ;;
  logins)
    rate="${1:-10}"
    dur="${2:-2m}"
    name="${LOAD_NAME:-logins-${rate}ps}"
    log "sign-ins at $rate a second for $dur (with a light read load) -> $RAW/$name.json"
    with_sampler "$name" k6 "$name" logins.js "LOGIN_RATE=$rate" "DURATION=$dur" "READ_RPS=${READ_RPS:-20}" \
      "ATTACK_RATE=${ATTACK_RATE:-0}" "ATTACK_IPS=${ATTACK_IPS:-1}"
    ;;
  stats)
    sample_once
    ;;
  down)
    compose down -v --remove-orphans
    ;;
  *)
    sed -n '2,20p' "$0"
    exit 2
    ;;
esac
