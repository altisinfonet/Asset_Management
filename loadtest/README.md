# Load test (M6-MON-04)

A repeatable load test of the whole product on **one imitated server** (the Cloud set-up: one VPS in India running
Coolify, PostgreSQL, PgBouncer, the api, worker, scheduler and ClamAV). The measured limits and the capacity model are
in [docs/engineering/capacity.md](../docs/engineering/capacity.md); this page is how to run it.

## What it is

| Part                                                                                                                                                                                                                                                                    | File                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The imitated server: the production image (`NODE_ENV=production`), all server processes on the **same 4 CPUs** (`cpuset`), memory limits adding up to about 8 GB, PostgreSQL settings for that size, a proxy hop (`TRUST_PROXY=1`)                                      | `compose.loadtest.yml`, `pgbouncer.ini`, `stack.env` (ports 420xx, project `atload`) |
| The dataset: 400 organisations through the demo seed's code path (four logins each), then size tiers: 3 of 400,000 assets (with licences, a year of audit log and history, webhook deliveries), 15 of 25,000, 60 of 2,500, the rest about 200; about 1.9 million assets | `seed.sh`, `seed/seed-tenants.mjs`, `scripts/ci/perf-seed.sh`                        |
| The request mix of many organisations (scan, asset detail and history, list, search, filters, dashboard, check-out + check-in, reports, CSV export, the public price list, sign-ins) at a fixed rate, an open model                                                     | `k6/mix.js`                                                                          |
| Sign-in bursts (argon2id) next to reads of other organisations, and wrong-password floods from one or many addresses                                                                                                                                                    | `k6/logins.js`                                                                       |
| The CPU cost of one argon2id check                                                                                                                                                                                                                                      | `argon2-bench.mjs`                                                                   |
| Resource samples (docker stats, PgBouncer pools, Postgres connections) and the Markdown summary                                                                                                                                                                         | `run.sh`, `summarize.mjs`                                                            |
| A small version for CI, on demand only                                                                                                                                                                                                                                  | `smoke.sh`, `.github/workflows/loadtest.yml`                                         |

The load generator is [k6](https://grafana.com/docs/k6/) in Docker (`grafana/k6:1.3.0`, pinned by digest in
`run.sh`), on CPUs of its own (`K6_CPUS`, default 8-15), so it never takes the server's CPUs. Nothing is installed
on the host and nothing is added to the pnpm workspace.

## Run it

Needs Docker with Compose 2.24+, bash (Git Bash on Windows) and Node 22+. About 8 GB of disk for the full dataset.

```bash
loadtest/run.sh build            # the api image, runtime target, as atload-api:local
loadtest/run.sh up               # the imitated 4 vCPU / 8 GB server
loadtest/run.sh seed             # 400 organisations, ~1.9M assets (about 25-40 minutes)
loadtest/run.sh mix 100 5m       # the mix at 100 requests a second for 5 minutes
STEP_DURATION=3m loadtest/run.sh steps 50 100 150 200 300   # find the knee
loadtest/run.sh logins 20 2m     # 20 sign-ins a second next to 20 reads a second
ATTACK_RATE=20 ATTACK_IPS=1 loadtest/run.sh logins 1 1m     # wrong passwords from one address
node loadtest/summarize.mjs --out loadtest/results/summary.md
loadtest/run.sh down             # deletes the stack and its volumes; then: docker rmi atload-api:local
```

The CPUs of the server (`VPS_CPUS`, default `0-3`), of mail and storage (`EXT_CPUS`) and of k6 (`K6_CPUS`) are
environment variables; the machine must have those CPUs. A smaller dataset: the variables at the top of `seed.sh`.

Raw results (`results/raw/`, k6 summaries, resource samples, the top SQL statements of each run) are git-ignored;
only the summary `results/summary.md` is kept in the repository.

The password of the load logins is generated by `seed.sh` into `.state/password` (git-ignored); nothing secret is
in these files. Organisations are `lt-0001` ...; the logins `owner@`, `admin@` (Asset manager), `technician@` and
`viewer@<slug>.example`.

## Smoke (CI, on demand)

`loadtest/smoke.sh`: 20 organisations (about 55,000 assets), the mix at 30 requests a second for a minute and sign-ins
next to reads; fails on more than 1% errors or a p95 above 2 s for any request kind. Takes 5-8 minutes with the image
built. On GitHub: Actions > **Load test smoke** > Run workflow (never on pull requests). It checks that the harness
still works, not the capacity.

## Never

- Point it at the founder's stack (project `assettracker`, ports 3000/3001/5433/6432/...) or at production.
- Commit `results/raw/` or `.state/`.
