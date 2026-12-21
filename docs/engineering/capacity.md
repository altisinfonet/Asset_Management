# Capacity of one server (M6-MON-04)

_Measured 2026-12-16/17 (AUDIT B.118). How to run it again: [loadtest/README.md](../../loadtest/README.md); the
summary tables of every run: [loadtest/results/summary.md](../../loadtest/results/summary.md)._

The Cloud starts on **one VPS in India** running everything under Coolify: PostgreSQL, PgBouncer, the api, the worker,
the scheduler and ClamAV (plan decision 35, amended 2026-12-10). This page says how much that one server carries, where
it breaks first, which server to rent for the pilot and for the launch, what a thousand assets and an organisation
cost, and when a second server or a separate database is needed.

## 1. The answer in short

| Question | Answer (4 vCPU / 8 GB, measured) |
|---|---|
| Requests a second it serves well, sustained | **about 50** of the realistic mix: p95 177 ms, no errors, half the CPU used (5 minutes, 1.8 million assets, 402 organisations) |
| Where it stops being reliable | **60-80 requests a second**: medians stay under 100 ms, but every minute or two a queue builds and p95 climbs to 2-10 s |
| What breaks first | **CPU**, shared by PostgreSQL (whole-organisation counts and reports of the largest organisations) and the one Node process of the api; then the api's database pool queues and, after 5 s, requests answer `503` (`Retry-After: 5`) |
| Sign-ins (argon2id) | one check costs **18-29 ms of CPU**; **30 sign-ins a second** leave the others served normally (their p95 44 ms); **60 a second** take more than 2 of the 4 CPUs and everyone waits (p95 2.6 s); wrong passwords from one address are cut off after 30 at no cost, from thousands of addresses they cost about 50 ms of CPU each |
| Data | 1.8 million assets with history, audit log and licences take **4.5 GB** of database |
| Safe load for the pilot server | **up to about 250 organisations or 1 million assets**, at the backlog's planning ratio of 0.2 requests a second per organisation at the busy hour |
| Recommended server | **8 vCPU / 16 GB / 320 GB from the start** (about $90-100 a month; changed 2026-12-18, section 7: the database, GlitchTip and Coolify's image builds share the server); 4 vCPU / 8 GB carries the measured load but leaves no memory for a deploy's build; the standby server before the paid launch |
| Cost | about **$0.06 per 1,000 assets** and **$0.20-0.25 per organisation** a month for the server, before the standby (section 7) |

The backlog's target (500 active organisations, 2 million assets, 100 requests a second sustained) is **not met by
one 4 vCPU / 8 GB server**: it holds about half of it. An 8 vCPU / 16 GB server is estimated to reach it (section 6);
that size was not measured.

## 2. How it was measured

- **Server imitated** in Docker on the development machine (`loadtest/compose.loadtest.yml`): PostgreSQL 18, PgBouncer
  1.26 (transaction pooling), the production image of the api, worker and scheduler (`NODE_ENV=production`) and ClamAV,
  all pinned to the **same 4 CPUs** (`cpuset`) like the processes of one VPS, with memory limits adding up to about
  8 GB (PostgreSQL 3 GB with `shared_buffers=1GB`, api 1.5 GB, worker 768 MB, scheduler 512 MB, ClamAV 2 GB). One
  proxy hop in front (`TRUST_PROXY=1`): every virtual user has its own client address, as real visitors behind
  Coolify's proxy. Mail and object storage are outside services in the Cloud (SMTP provider, Cloudflare R2), so mailpit
  and MinIO ran on other CPUs.
- **Data**: 400 load organisations made by the demo seed's own code path (each with about 200 assets, people,
  locations, licences, loaners, paused webhooks and four logins), then grown into tiers: **3 organisations of 400,000
  assets** (with 2,000 licences, 300,000 audit entries and 200,000 history rows each), 15 of 25,000, 60 of 2,500 and
  322 of about 200. Total **1,809,420 assets, 402 organisations, 4.5 GB**. The seed took 28 minutes.
- **Load**: k6 1.3.0 (Docker, pinned by digest) on 8 other CPUs, an **open model** (requests arrive at a fixed rate
  whatever the answers do, like real people). The mix, by share of requests:

  | Kind | Share | Requests |
  |---|---|---|
  | Scan (the phone's hot path) | 24% | `GET /v1/scan/resolve?code=<tag>` |
  | Asset detail | 16% | `GET /v1/assets/{id}`, a quarter of them `/history` |
  | Asset list | 13% | `GET /v1/assets?limit=50`, 30% with `include_total=true` |
  | Search | 11% | `GET /v1/assets?q=`, 30% the global `GET /v1/search?q=` |
  | Filters | 9% | state, assigned, warranty and purchase-date filters with sorting |
  | Dashboard | 9% | `/v1/dashboard/counts`, `/v1/dashboard/activity`, `/v1/assets/summary` |
  | Check-out + check-in | 10% | `POST .../checkout` and `.../checkin` (history, audit, outbox, webhooks) |
  | Public price list | 6% | `GET /v1/public/prices?country=` (no sign-in) |
  | Reports | 1% | `/v1/reports/inventory` first page, `/v1/reports/overview` |
  | Sign-in | 1% | `POST /v1/auth/login` (argon2id) |
  | CSV export | 0.05% | `POST /v1/exports` of all assets, the worker writes it (about 2 a minute at 50 req/s) |

  The traffic of an organisation follows its size: 15% of requests go to the three 400,000-asset organisations, 20% to
  the 25,000 ones, 25% to the 2,500 ones and 40% to the small ones.
- **Recorded** per run: p50/p95/p99 per kind of request, errors, CPU and memory of every container, PgBouncer's
  waiting clients, PostgreSQL's active connections, the api's pool use and event-loop delay, and the 15 heaviest SQL
  statements (`pg_stat_statements`).

## 3. Results

### 3.1 The request mix (one api process, `DB_POOL_MAX=20`, PgBouncer pool 24)

| Rate asked | Length | Achieved | p50 (scan / list / detail) | p95 all | Errors | CPU used of 400% | Verdict |
|---|---|---|---|---|---|---|---|
| 50 req/s | 5 min | 49.5 | 19 / 17 / 16 ms | **177 ms** | 0 | 214% | **good** |
| 60 req/s | 5 min | 56.7 | 49 / 53 / 43 ms | 9.8 s | 0 | 276% | queue in the last third |
| 80 req/s | 3 min | 75.4 | 37 / 37 / 32 ms | 308 ms | 0 | 314% | good for 3 minutes |
| 80 req/s | 5 min | 74.5 | 39 / 42 / 34 ms | 2.0 s | 0 | 276% | queues every minute or two |
| 100 req/s | 5 min | 89 | 9.7 s | 14.7 s | 16% | 371% | overloaded |
| 80 req/s, **two** api processes | 5 min | 68.8 | 12 s | 14.5 s | 37% | 372% | worse: the CPUs are the limit, not the one Node process |

Per kind at 50 requests a second (5 minutes):

| Request | p50 ms | p95 ms | p99 ms |
|---|---|---|---|
| Scan | 18.6 | 74.9 | 190 |
| Asset detail | 15.5 | 69.8 | 193 |
| Asset history | 16.6 | 75.7 | 188 |
| Asset list | 16.9 | 86.6 | 200 |
| Search (assets) | 16.5 | 122 | 315 |
| Global search | 29.9 | 288 | 482 |
| Filters | 34.0 | 336 | 633 |
| Dashboard counts | 33.5 | 280 | 725 |
| Dashboard activity | 24.6 | 165 | 568 |
| Home summary | 39.0 | 568 | 1,599 |
| Check-out | 34.0 | 164 | 604 |
| Check-in | 30.8 | 121 | 577 |
| Report, inventory page | 102 | 1,992 | 2,870 |
| Reports overview | 102 | 1,678 | 2,329 |
| CSV export (the request) | 110 | 316 | 328 |
| Public prices | 13.9 | 81.3 | 546 |
| Sign-in | 110 | 368 | 1,893 |

CSV exports of all assets were ready after 2 s (median) to 4 s; none was refused by the plan's export quota. Every
check-out and check-in succeeded (each virtual user owns its asset, so there were no conflicts).

The p95 of reports, the overview and the Home summary come from the three 400,000-asset organisations: those
requests evaluate the whole organisation (B.76's open item). For a small organisation the same requests take 10-40 ms.

### 3.2 Before the pool fix

The same image with the old default `DB_POOL_MAX=10` (PgBouncer pool 16): 50 req/s for 3 minutes was fine (p95
128 ms), but **80 req/s gave p95 4.1 s and 100 req/s 8.7 s** while PostgreSQL still had idle CPU (187% of 400%): the
api's 10 connections were the queue. With 20 connections, 80 req/s for 3 minutes gave p95 308 ms. See section 5.

A first version of the mix with 3% reports and 0.5% CSV exports (30 full exports a minute at 100 req/s, an unrealistic
rate) overloaded the server at 50 req/s (p95 4.8 s): reports and exports of the largest organisations are the most
expensive requests the product has, and their share decides the capacity more than anything else.

### 3.3 Sign-ins (threat model T-AUTH-10)

`loadtest/argon2-bench.mjs` in the api image, argon2id m=19 MiB, t=2, p=1 (the api's parameters):

| | One CPU | Four CPUs |
|---|---|---|
| One check at a time | 19 ms wall, **18 ms CPU** | same |
| Most checks a second | about 40 | about 135-150 (one api process; libuv's 4 threads) |
| CPU per check when several run at once | 24-33 ms | 26-29 ms |
| Memory | 19 MiB per check in progress; at most 4 at once per api process (76 MiB) | |

On the imitated server, correct sign-ins of people of every organisation (each from its own address) next to 20 reads a
second of 50 other organisations, for one minute each:

| Sign-ins a second | Sign-in p50 / p95 | Others' scan p95 / list p95 | api CPU | Verdict |
|---|---|---|---|---|
| 30 | 54 / 129 ms | 44 / 41 ms | 103% | fine |
| 60 | 630 / 2,546 ms | 2,606 / 2,524 ms | 221% | everyone waits |

So a sign-in costs about **30 ms of CPU in all** (argon2 plus the session); one server takes 30 a second without
anybody noticing and saturates around 60. All 5,892 correct sign-ins succeeded: the per-address throttle counts only
failures (a success is refunded), so a burst of real people is never refused.

Wrong passwords (`ATTACK_RATE`, a random account each time):

| Flood, one minute | Answers | Wrong-password p50 | Others' scan p95 / list p95 | api CPU |
|---|---|---|---|---|
| 20 a second from **one** address | 30 x `401`, then 1,171 x `429` | 5.5 ms | 24 / 22 ms | 23% |
| 40 a second from **5,000** addresses | 2,141 x `401` (each an argon2 check), 249 x `429` (accounts locked after 50) | 72 ms | 141 / 91 ms | 212% |

The throttles bound the cost per address (30 failures in 15 minutes, `LOGIN_MAX_FAILURES_PER_IP`) and per account
(50 from all addresses); a refused attempt (`429`) does no argon2 work, because the counters are reserved before the
password is checked. What they cannot bound is many addresses: an attacker with thousands of addresses gets 30 argon2
checks from each: **40 wrong passwords a second from 5,000 addresses took 2.1 of the 4 CPUs** (about 50 ms each with
the security log), and the others' p95 went from about 25 to 90-140 ms; about 80 a second would saturate the server.
That is the remaining T-AUTH-10 risk; the answer is at the edge (Cloudflare's rate limiting or bot rules on
`/v1/auth/login`, M6-SEC-03), not in the api.

### 3.4 Memory and connections

Peak memory at 50 req/s: PostgreSQL 2.8 GB (its limit was 3 GB, the rest is its cache), api 370-480 MB, worker
260-340 MB, scheduler about 200 MB, PgBouncer 12 MB, ClamAV 1.0 GB. PostgreSQL had at most 15-29 connections
active; PgBouncer never had a client waiting once its pool was 24.

## 4. Where it breaks first

1. **CPU, shared by PostgreSQL and the api.** At 50 req/s PostgreSQL averaged 1.0-1.5 CPUs and the api 0.5-0.8; at
   80-100 req/s together they use all four. Two api processes did not help (section 3.1): the CPUs are full.
2. **Whole-organisation queries of the largest organisations.** The heaviest statements at 50 req/s were the Home
   summary (`GET /v1/assets/summary`, 119 ms on average, several counts over the whole organisation), the inventory
   report's first page (458 ms), the global search (`strpos` over `search_text`, 42 ms; 91 ms under load), the asset
   lists with filters and sorting (50-65 ms), the dashboard's counts per category and status (20-23 ms each) and
   `include_total` counts (15 ms). Each of them grows with the organisation: on a 400,000-asset organisation a count is
   about 46 ms when the server is idle. Scans, details and check-outs are index lookups (under 1 ms in PostgreSQL).
3. **Memory for PostgreSQL's cache.** 4.5 GB of data did not fit in the 3 GB PostgreSQL had here, and stalls showed
   reads from disk (`DataFileRead`) and WAL flushes. On a real 8 GB VPS PostgreSQL can use the whole operating-system
   cache, which helps; at 2 million assets the data no longer fits in 8 GB.
4. **The api's database pool**, before the fix (section 5).

When the server is overloaded, requests wait in the api for a database connection; after 5 s (`maxWait` of a tenant
transaction) the api now answers **`503 unavailable` with `Retry-After: 5`** instead of a `500` (section 5). The public
price list, which needs no tenant transaction, stayed fast throughout (p95 under 0.5 s even at 100 req/s).

## 5. Fixes made

| Fix | Why | Proof |
|---|---|---|
| `DB_POOL_MAX` default **10 -> 20** (`apps/api/src/config/env.ts`) | At 10 the api queued requests for a connection while PostgreSQL had idle CPU: 80 req/s p95 4.1 s -> 308 ms with 20 | runs of section 3.1/3.2; `config/env.test.ts` asserts the default |
| An overloaded pool answers **`503` + `Retry-After: 5`**, not `500` (`platform/problem.filter.ts`) | 9,332 `500`s at 100 req/s were "Unable to start a transaction in the given time" (Prisma P2028): nothing went wrong, the request just never started, so it is safe to retry | `platform/problem.test.ts`; the 80 req/s two-process run answered 8,624 `503`s and no `500` |
| PgBouncer `default_pool_size` **24** in the Cloud configuration | With the api asking for 20 connections, a pool of 16 only moves the queue into PgBouncer | `loadtest/pgbouncer.ini`; no waiting client at 50-80 req/s |
| PostgreSQL settings for a shared 8 GB server | `shared_buffers=1GB`, `effective_cache_size=3GB`, `work_mem=8MB`, `maintenance_work_mem=256MB`, `random_page_cost=1.1`, `max_parallel_workers_per_gather=1`, `max_connections=200`, `shm_size` 1 GB | `loadtest/compose.loadtest.yml`, the settings the runs used |

The development stack keeps its PgBouncer pool of 16 on purpose (the isolation suite wants few server connections);
the e2e suite keeps `DB_POOL_MAX=6`.

**Recommendations not done here** (each is real work with its own tests):

1. **Cache or pre-count the whole-organisation numbers** (Home summary, dashboard counts, `include_total`, the Reports
   overview) per organisation for 30-60 seconds, keyed by the caller's location scope, or keep counters updated by
   the writes. This is the biggest lever: these requests are 9% of the mix and most of PostgreSQL's time.
2. **Reports' first page on large organisations** (B.76's open item, confirmed): an index-ordered first page instead of
   evaluating the whole organisation.
3. **Global search**: a trigram index on `asset.search_text` (today a scan of the organisation with `strpos`).
4. **Planner estimates under RLS**: `tenant_id = current_setting(...)` is estimated at about 4,700 rows when the
   organisation has 400,000; plans for the largest organisations may be chosen for a small one.
5. **Sign-in floods from many addresses**: rate limiting at the edge (Cloudflare) for `/v1/auth/login`; optionally
   lower `UV_THREADPOOL_SIZE` (default 4) to 2 so argon2 can never take more than two CPUs of the server.
6. **Two api processes** (Coolify replicas or Node's cluster) only on a server with spare CPUs (8 vCPU): on 4 vCPU they
   made things worse.

## 6. Capacity model

**Demand.** The backlog plans one cell for 500 active organisations, 2 million assets and 100 requests a second at
the busy hour: **0.2 requests a second per organisation**, or **0.05 per 1,000 assets**. Early real numbers will
replace this ratio (the per-organisation usage views of M6-TOPS-03 and the api's request metrics give it).

**Supply** (the mix above; "safe" leaves the CPU half free for spikes, backups, migrations and the nightly jobs):

| Server | Safe sustained | Limit | Organisations at 0.2 req/s | Assets in the database | Source |
|---|---|---|---|---|---|
| 4 vCPU / 8 GB | 50 req/s | 60-80 req/s | **about 250** | up to **about 1 million** (RAM for the cache) | measured |
| 8 vCPU / 16 GB | about 100 req/s | about 150 req/s | about 500 | about 2-2.5 million | estimated: twice the CPU and the cache, two api processes; **not measured** |

Rules of thumb from the runs:

- **CPU**: about 40 ms of server CPU per request of the mix on average (2.14 CPUs for 50 req/s), and about 30 ms per
  sign-in. A report page or the Home summary of a 400,000-asset organisation costs 0.1-0.5 s of database time.
- **Disk**: about **2.5 GB per million assets** with a year of history and audit log (4.5 GB for 1.8 million), plus WAL
  and the backups' local copies; files and photos are in R2, not on the server.
- **Memory**: Coolify (about 0.5-1 GB), GlitchTip (about 1 GB), ClamAV (1 GB), the api and worker (about 1 GB), and
  PostgreSQL's shared buffers (1-2 GB) plus as much cache as the database's hot part. 8 GB is right up to about
  1 million assets; past that, 16 GB.
- **Largest organisation**: an organisation of 400,000 assets works (scans and details as fast as anywhere), but its
  reports and dashboard take seconds under load. Until recommendation 1 and 2 are done, organisations above about
  100,000 assets should be watched on their own.

## 7. Servers and cost

Prices are the Cloud set-up's hosting band ($40-100 a month for the server; DigitalOcean Bangalore or similar, December
2026), plus about $10-20 a month for R2 storage and backups, e-mail sending and the domain.

| Phase | Server | Server cost | With storage, mail, backups | Organisations | Assets | Per 1,000 assets | Per organisation |
|---|---|---|---|---|---|---|---|
| **Pilot** (5-50 organisations) | 4 vCPU / 8 GB, 160 GB SSD | about $48 | about $60 | up to 250 | up to 1 million | **$0.06** at 1 million (more while the server is empty) | **$0.24** at 250 |
| **Launch** | 8 vCPU / 16 GB, 320 GB SSD | about $96 | about $115 | up to 500 (estimated) | up to 2 million | **$0.06** at 2 million | **$0.23** at 500 |
| Launch with the standby server (decision 35: before the paid launch) | two 8 vCPU / 16 GB | about $192 | about $210 | same | same | **$0.11** | **$0.42** |

**Changed 2026-12-18 (ED-97, AUDIT B.128): rent the launch size for the pilot.** With PostgreSQL on the server (the
founder's decision of 2026-12-18), the memory limits of every container on 4 vCPU / 8 GB add up to the whole machine
(PostgreSQL 1.75 GB, ClamAV 1.5 GB, api 1 GB, worker and scheduler 1 GB, the small ones 0.4 GB, Coolify 0.75 GB,
GlitchTip 1 GB, Alloy and the system 0.65 GB) and Coolify's image builds (2-3 GB for 10-20 minutes per deploy) have no
room; on 8 vCPU / 16 GB the same list with larger limits (PostgreSQL 5 GB) totals about 13.5 GB and leaves about
2.5 GB for builds. The table is [deploy-coolify.md](runbooks/deploy-coolify.md) section 3. The 16 GB server (about
$96) costs less than the earlier plan of the 8 GB server plus a managed database (about $48 + $60). The 4 vCPU / 8 GB
row stays possible with GlitchTip hosted elsewhere and a swap file.

**A small test on a shared server** (unreleased, in 0.8.10; ED-104, AUDIT B.145) is not a size of this table: limits of 3.9 GiB in
all, about 2 GiB in use with 10 people at work, for a small group of testers. Its numbers are in
[deploy-coolify.md](runbooks/deploy-coolify.md) section 17.

At these sizes hosting is far below the plan prices (Starter and Pro are tens of dollars a month): the gross margin is
decided by payment fees and support, not by the server, as long as the large organisations' reports are watched.

## 8. When to add a second server or a separate database

Add capacity when any of these holds for a week at the busy hour (Grafana Cloud, the api's `/metrics`):

- **Requests**: more than **35 req/s** sustained on the 4 vCPU server (70% of the safe 50), or more than about 70 on
  the 8 vCPU one: move to the next size first (a VPS resize is minutes of downtime).
- **CPU**: the server above 60% average, or PostgreSQL alone above 1.5 CPUs.
- **Errors**: any `503 unavailable` from the api (the pool waited 5 s), or the api's `db_pool_connections{state="waiting"}`
  above 0 for minutes.
- **Data**: the database larger than half the server's RAM (4 GB on 8 GB, 8 GB on 16 GB), or the disk 70% full.

What to add, in order:

1. **Resize** the VPS (4 -> 8 vCPU, 8 -> 16 GB) and give the api two processes. Cheapest; no code or architecture change.
2. **Move PostgreSQL to its own server** (or a managed PostgreSQL) when the server needs more than 8 vCPU / 16 GB, when
   PostgreSQL alone needs more than half the CPUs, or when the standby must be a real replica: the api, worker,
   scheduler and ClamAV then share an app server, and PostgreSQL gets all of its machine's memory for its cache.
3. **A second app server** behind a load balancer for availability (decision 35, before the paid launch) or when the
   api processes need more than one server's CPUs; the database stays one.
4. **A second cell** (another set of servers with its own database) only past several thousand organisations; the
   product already keeps every organisation in one cell's database by `tenant_id`.

## 9. What was not verified

- **A real VPS.** The runs imitated one in Docker Desktop on a 28-CPU Windows server: the 4 CPUs were reserved with
  `cpuset`, but other test stacks on the same machine were running at the same time and were not pinned away from
  those CPUs, and Docker Desktop's virtual disk is not a VPS's NVMe. The 60 and 80 req/s runs varied from run to run
  (80 req/s: p95 0.3 s in one run, 2.0 s in another). Treat the limits as **±25%**, and repeat `loadtest/run.sh mix 50`
  on the real server before the first pilot customer.
- **PostgreSQL's memory**: its cache was capped at 3 GB by the container; on the VPS it shares 8 GB with the rest.
- **8 vCPU / 16 GB** was not measured; its row is an estimate.
- **Coolify, GlitchTip and the reverse proxy** were not on the imitated server (their memory is estimated above); TLS
  termination's CPU is not counted.
- **Webhook fan-out**: the demo webhooks are paused, so check-outs queued events without delivering them; delivery to
  real endpoints was not loaded. **File uploads and ClamAV scans** were not in the mix. **The phone's sync** was
  imitated by scans and detail reads, not by the app itself.
- **Long runs**: the longest run was 5 minutes; autovacuum and checkpoints over hours, and the nightly jobs at scale,
  were not measured.
- The load generator ran on the same physical machine (on separate CPUs).
