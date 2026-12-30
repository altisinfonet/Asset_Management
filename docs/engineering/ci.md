# CI, security scanning and performance budgets

Stories: M1-CI-01 to M1-CI-05, M1-OPS-01 (the `/metrics` check). Gates are cumulative: once a gate is
a required check on `main`, it stays one (`docs/05_backlog.md` 9.3).

## 1. Workflows

| File                              | Triggers                                              | Jobs                                                                                                   |
| --------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `.github/workflows/ci.yml`        | PR (`check`, `site-e2e`); push to `main` (all but publishing while the repository is public, ED-113); tag `v*` and manual `full` (everything) | `check`, `web-e2e` (mock API, optional), `site-e2e`, `docs-e2e` (optional), `api-e2e` (Postgres 16 and 18), `mobile`, `image`, `compose-smoke`, `web-e2e-real`, `image-scan`, `publish` and `publish-more` (main only), `ci-gate` |
| `.github/workflows/security.yml`  | PR, push to `main`, daily (03:41 UTC), manual         | `dependency-audit`, `secret-scan`                                                                      |
| `.github/workflows/codeql.yml`    | PR, push to `main`, weekly (Wed), manual; public repository only | CodeQL for `javascript-typescript` and `actions`                                                       |
| `.github/workflows/perf.yml`      | manual | `perf` (performance budgets)                                                                           |
| `.github/workflows/loadtest.yml`  | manual only (never on a PR)                           | `smoke` (the load test in small: 20 organisations, the request mix 1 minute, sign-ins; [loadtest/README.md](../../loadtest/README.md), M6-MON-04) |
| `.github/workflows/ghcr-cleanup.yml` | manual only (dry run unless unticked)         | `cleanup` (deletes old image versions in GHCR; section 10) |
| `.github/workflows/upgrade.yml`   | manual (`from_ref`)                                   | `upgrade` (the previous release against the new schema; section 7)                                     |
| `.github/workflows/dast.yml`      | manual (`scans`, `api_minutes`)                       | `dast` (OWASP ZAP baseline and API scan of a local stack; section 9; never on pull requests)          |
| `.github/actions/setup`           | composite action                                      | Node from `.nvmrc`, pnpm via corepack, cached pnpm store, `pnpm install --frozen-lockfile`            |
| `.github/dependabot.yml`          | weekly                                                | grouped updates for npm (pnpm workspace), GitHub Actions, Dockerfiles and compose images                |

Since 0.8.9 (ED-102) the `api-e2e` job starts two MinIO servers, on 9000 and on 9100 (`S3_SECOND_ENDPOINT`): the
tests of the console's Storage settings switch from one to the other. Without the second one they are skipped,
which `assert-no-skips.mjs` does not accept.

What runs when, and the Actions minutes: section 10. Concurrency: a new push to a PR cancels the superseded run of
that PR; runs on `main`, on tags and started by hand are never cancelled. Caching: the pnpm store (key = lockfile hash), the Turborepo cache `.turbo`
(key = commit, restore by prefix), the Docker layer cache (`type=gha`) and the Trivy database (daily key).

### What each job proves

| Job (check name)                                       | Proves                                                                                                                                                                                  |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Lint, typecheck, test, build`                         | Every migration after 0260 is expand-only or a verified, marked contract step (migration classifier, section 7); the contract and its generated docs are current and every web API call is a documented operation (UI-API parity), the contract lints and the HTML API reference builds (section 8); Prettier, ESLint (including the module-boundary and database-client import rules), typecheck, unit tests, build of every package, web static export without forbidden features (ADR 0002) |
| `API e2e + tenant isolation (Postgres 16)` and `(... 18)` | Migrations apply twice (second is a no-op), schema lint and role audit, Prisma `schema.prisma` has not drifted (Postgres 18), the isolation and e2e suites (including the API conformance suite over every operation, section 8) pass DIRECT and THROUGH PgBouncer 1.26.1 (with the negative control), with every environment variable set so that **no test is skipped** (`scripts/ci/assert-no-skips.mjs`), against Mailpit for the mail path; the bootstrap CLI and seed are idempotent |
| `Mobile app (Expo)`                                    | The Expo app (`apps/mobile`): its workspace packages build, typecheck, ESLint, unit tests (jest-expo), one React / React Native in the graph, every native dependency bundled in Expo Go of the SDK (`check:expo-go`), `expo install --check`, and the Android and iOS bundles export |
| `Image build (api runtime)`                            | The runtime image builds from the monorepo root, once; the same image is used by the next three jobs                                                                                   |
| `Compose smoke`                                        | `docker compose up` with the image, `/readyz` becomes ready (database reachable, every migration applied), `GET /v1/health` is ok, unauthenticated `/v1/auth/me` is 401, the seeded demo Viewer signs in and reads `/v1/assets` (one authenticated call), `/metrics` is not served publicly and ops port 9464 is not published, worker and scheduler become healthy, `down -v` |
| `Web e2e (real stack)`                                 | The production static export against the compose stack of the same image (`/v1` proxied to the API): sign in with password and TOTP, category + custom field + model, asset with a generated tag, edit and a 412, list filter, bulk edit / archive / restore, palette search, tag numbering template, 409 with usage counts, the other tenant gets 404, invitation mail in Mailpit, sign out. Playwright project `real`, `apps/web/e2e-real/`; traces are uploaded on failure |
| `Image scan (Trivy) and SBOM`                          | No fixable HIGH or CRITICAL vulnerability in the runtime image (Debian packages and Node packages) with no exceptions (the bundled npm is removed from the image); the CycloneDX SBOM is stored as an artifact (90 days) |
| `Publish image to GHCR`                    | On a release tag or a manual full run, pushes `ghcr.io/<owner>/<repo>/api:<sha>` (plus the release tag name; `:main` on `main`) after everything above passed, with `scripts/ci/push-image.sh` (below)                                       |
| `Publish web / site / docs / postgres image to GHCR` | Job `publish-more` (released in 0.8.10, ED-104), after the same checks: builds each image with `deploy/coolify/build-images.sh` (the addresses of `deploy/coolify/.env.example` are built into web, site and docs), scans every one of them with the same Trivy gate as the api image (the database image too since AUDIT B.146), signs in and pushes the same tags with `scripts/ci/push-image.sh`. Permissions: `contents: read`, `packages: write`. Like `publish` not part of `CI gate` |
| `CI gate`                                              | All of the above succeeded (one stable name for branch protection) and reports the total pipeline time (full runs only)                                |
| `Dependency audit`                                     | `pnpm audit --prod` is clean (no exceptions for what ships); `scripts/ci/audit.mjs` finds no unlisted high or critical advisory and no expired exception                                |
| `Secret scan (gitleaks)`                               | No secret in the PR's commits (or the whole history on `main`) and none in the working tree                                                                                             |
| `CodeQL (javascript-typescript)` / `CodeQL (actions)`  | CodeQL `security-extended` queries find nothing new on the code and on the workflow files                                                                                               |
| `Previous release against the new schema` (manual, not a PR check) | The newest release's api, worker and scheduler keep working after this commit's migrations: sign in, list assets, check out and in, kept running and restarted; then the new roles on the upgraded database (section 7) |
| `Performance budgets` (manual, not a PR check)        | `/v1/health` p95 within budget; asset list, search and tag lookup over HTTP; in process (PERF=1): list, search, lookup, scan, check-out, scoped access, the 500-label PDF, import throughput and dry run, the stocktake (section 4) |

Reading a hosted failure without signing in: the API e2e steps add vitest's `github-actions` reporter, so every
failed test is an annotation on the run (the public `check-runs/<id>/annotations` API shows it; step logs and
artifacts need a GitHub login). The runners are UTC: anything that writes a local time (zip timestamps, dates
formatted without a zone) must not depend on the developer's time zone (B.40). The optional mock web e2e job has
30 minutes (the suite takes about 15 on the runner); its "Open PDF" test (`e2e/open-pdf.spec.ts`) runs in the full
Chromium build (`channel: 'chromium'`), because Playwright's default headless shell has no PDF viewer.
The app's unit tests (`apps/mobile`, jest-expo) run twice: in the root `turbo run` of `Lint, typecheck, test, build`
next to the web build, `tsc` and ESLint, and on their own in `Mobile app (Expo)`. Their test timeout is 30 s, because the
first component test of a file renders React Native cold (about 3 s on an idle runner, over jest's default 5 s under
the turbo run's load; B.42). The background transactions that issue password-reset links wait up to 30 s for a pool
connection, so a busy PgBouncer pool in the pooled e2e step delays a link instead of dropping it (B.42).
The type checks of the three Next.js apps (`apps/web`, `apps/site`, `apps/docs`) wait for the same app's build
(`turbo.json`): `next typegen` and `next build` write the same `.next/types` folder, and run side by side the build
can remove a file the check is reading ("Cannot find module './routes.js'"). The web app has had this since 0.1; the
website and the docs site since 0.8.11, after the release commit's new version numbers made both run at once.

## 2. Required status checks (branch protection on `main`)

Branch protection is the founder's one-time action (backlog F-01). Settings, Branches, rule for `main`:
require a pull request, require status checks to pass and the branch to be up to date, require
review from Code Owners (after replacing `@OWNER` in `.github/CODEOWNERS`), no force pushes, no deletions.

Add these as **required** status checks (names are the job names above): `Lint, typecheck, test, build`,
`Website e2e (apps/site)`, `Dependency audit` and `Secret scan (gitleaks)`; while the repository is public also
`CodeQL (javascript-typescript)` and `CodeQL (actions)`. Do not require `CI gate` or any long job: they do not run on
pull requests (section 10). A private repository on the Free plan has no branch protection; the checks then only
report.

`Lint, typecheck, test, build` also runs `node deploy/coolify/small-server.mjs --check` (released in 0.8.10): the four
`deploy/coolify/small-server*` files are made from the normal Coolify files and must be current. After an edit of
`docker-compose.yml`, `database.yml` or their env examples run `node deploy/coolify/small-server.mjs` and commit the result.

## 3. Security scanning (M1-CI-03)

| Control                       | Tool                              | Gate                                                    | Exceptions                                                        |
| ----------------------------- | --------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------- |
| SCA                           | `pnpm audit` via `scripts/ci/audit.mjs` | high and critical fail; production deps never excepted | `.github/security/audit-allowlist.json`                           |
| Secret scanning               | gitleaks 8.30.1 (docker)          | any finding fails                                       | `.gitleaks.toml` (documented allow-list) and `.gitleaks-baseline.json` |
| Image vulnerabilities         | Trivy 0.76.2 (docker)             | fixable HIGH and CRITICAL fail (`--ignore-unfixed`); api, web, site, docs and the database image | `.github/security/trivy-ignore.yaml` (two entries for the database image until 2027-01-05, AUDIT B.146) |
| SBOM                          | Trivy, CycloneDX 1.7              | n/a (artifact `sbom-api-image-cyclonedx`, 90 days)      | n/a                                                               |
| SAST                          | CodeQL, `security-extended`       | new alerts fail the PR check                            | dismiss in the Security tab with a reason                         |
| Dependency and Action updates | Dependabot                        | n/a (PRs, grouped weekly)                               | n/a                                                               |

**Pushing to the registry** (`scripts/ci/push-image.sh`, AUDIT B.146): each tag is pushed with `docker push`; a failure that
can pass (a 5xx, a rate limit, a broken connection, a layer the registry lost) is retried up to four times with a wait of 15,
30 and 60 seconds; one that cannot (no such image on the runner, a refused manifest) stops at once. Every failure ends with
an `::error::` line on the job's page that names the likely cause and quotes docker's last words. Then the registry is asked
for the tag (`docker buildx imagetools inspect`) and must answer with the digest the push printed; otherwise the job fails.
`PUSH_ATTEMPTS` and `PUSH_BACKOFF` change the numbers.

**The database image's Debian packages** come from `snapshot.debian.org` at the time `DEBIAN_SNAPSHOT` in
`docker/backup/Dockerfile` names (at least two weeks back), so a build never takes a package younger than that. When a
fix is younger, it waits for the next move of the snapshot with an expiring Trivy exception, as on 2026-12-22.

**Exceptions expire.** Every allow-list entry carries a reason and an expiry date at most 90 days out.
`scripts/ci/audit.mjs` fails on an expired entry or one that no longer matches anything to remove; Trivy
stops honouring an entry after its `expired_at`; gitleaks entries are narrow (path plus pattern) and
reviewed through CODEOWNERS. A critical advisory in production dependencies cannot be allow-listed.

Secret scanning locally (history from a checkout, then the working tree):

```bash
# history of the current checkout (mount the repo, scan commits), then files on disk
docker run --rm -v "$PWD:/repo" -w /repo zricethezav/gitleaks:v8.30.1 detect --source /repo \
  --config /repo/.gitleaks.toml --baseline-path /repo/.gitleaks-baseline.json --redact
docker run --rm -v "$PWD:/repo" -w /repo zricethezav/gitleaks:v8.30.1 detect --no-git --source /repo \
  --config /repo/.gitleaks.toml --redact
```

The allow-list covers: `spikes/` (throwaway test passwords), `docker/secrets/master_key.dev` (the dummy
dev master key), one fake idempotency key in a unit test and one prose false positive in the backlog.
In a Git worktree the container cannot follow the `.git` file; scan from the main checkout, or use only
the `--no-git` form (and keep `node_modules` out of the scan root).

Image scan locally (Docker on Git Bash needs `MSYS_NO_PATHCONV=1`):

```bash
docker build -f apps/api/Dockerfile --target runtime -t assettracker-api:ci .
docker save assettracker-api:ci -o api-image.tar
docker run --rm -v "$PWD:/work:ro" -v "$PWD/.github/security:/sec:ro" -v trivy-cache:/root/.cache aquasec/trivy:0.76.2 \
  image --input /work/api-image.tar --severity HIGH,CRITICAL --ignore-unfixed --ignorefile /sec/trivy-ignore.yaml --exit-code 1
```

Dependency audit locally: `pnpm audit --prod --audit-level high` (the no-exceptions step) and
`node scripts/ci/audit.mjs` (exit 0 clean, 1 findings, 2 registry not reachable). The audit runs daily, so an advisory
published against an unchanged lockfile fails it: fix it by upgrading or with a `pnpm-workspace.yaml` override to the
patched version (each override says why and when to remove it), never with an exception for a production dependency
(B.42: `cross-spawn` 7.1.2 for GHSA-ghv9-86vm-4v8m under Expo and React Native).

CodeQL on a **private** repository needs GitHub Advanced Security, which we do not have: the job is skipped there
(`codeql.yml`), so SAST stops when the repository goes private. `CODEQL_DISABLED=true` (repository variable) skips it
too.

Pins: the workflow actions use major tags and Dependabot bumps them. Since 2026-11-30 (AUDIT B.40) every
action runs on Node 24: `actions/checkout@v7`, `actions/setup-node@v7`, `actions/cache@v6`,
`actions/upload-artifact@v7`, `actions/download-artifact@v8`, `docker/setup-buildx-action@v4`,
`docker/build-push-action@v7`, `docker/login-action@v4`, `github/codeql-action@v4`. Pinning every action to a
commit SHA is the stricter option and a good follow-up (Dependabot can maintain SHA pins with the version in a
comment).

Base image updates: the runtime stage of `apps/api/Dockerfile` runs `apt-get upgrade` on top of the pinned
`node:24-slim` digest, because the official image is rebuilt only every few days to weeks and the gate fails on
a fixable Debian finding in between (B.40: libpam, zlib and libzstd). The `image` job builds that stage with
`no-cache-filters: runtime`, so a later run of an unchanged commit scans that day's security updates rather
than a cached layer. No schedule scans an unchanged commit any more: run the workflow by hand for that. Still bump the digest when a new `node:24-slim` appears.

## 4. Performance budgets (M1-CI-05)

`.github/workflows/perf.yml` is run by hand. It builds the image, brings the Compose stack up with
`scripts/ci/compose-smoke.sh` (`KEEP_STACK=1`), seeds, runs `scripts/ci/perf-check.mjs` and uploads
`perf-results.json` (90 days, one per night = the trend) plus a summary table. The script is
dependency-free (Node 22+, global `fetch`): `PERF_CONNECTIONS` (default 10) concurrent connections for
`PERF_DURATION` (default 10) seconds per endpoint after a warm-up, p50/p95/p99, error rate. Budgets live in
`scripts/ci/perf-budgets.json`.

| Endpoint                          | Budget (p95, server side)  | Source                         | State today                                                             |
| --------------------------------- | -------------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| `GET /v1/health`                  | < 100 ms                   | proposed by this repo          | enforced                                                                |
| `GET /v1/assets` (list)           | < 500 ms                   | backlog 9.3, plan P9           | enforced (2 x 50,000 assets); p95 61 ms measured locally on 2026-11-18  |
| `GET /v1/assets?q=` (search)      | < 200 ms                   | backlog 9.3                    | enforced; p95 89 ms measured locally                                    |
| `GET /v1/assets?tag=` (tag lookup)| < 150 ms                   | backlog 9.3                    | enforced; p95 56 ms measured locally                                    |

**M5 operations (M5-QA-01, AUDIT B.76).** `perf-seed.sh` also seeds the M5 data model (`PERF_M5=1`, the default:
`scripts/ci/perf-seed-m5.sql` per tenant: places for the PERF assets, 3,000 people, 10,000 open and 20,000 returned
check-outs, 5,000 repairs, 5,000 licences with 10 active seats each on people and assets, a year of asset history
(2 x 200,000) and audit log (2 x 300,000), 100,000 deliveries of one webhook endpoint of Acme), and the budgets file
measures 51 endpoints: scan resolve (150 ms) and global search (200 ms); the licence list, its sort, search and
seat filters and the seat lists (300 / 500 / 200 ms, ED-66); the 11 reports' first pages, two with totals, and the
Reports overview for 7 days, 30 days, 90 days, 12 months and 12 months by day (500 ms, ED-72); the five dashboard
widgets (500 ms); the audit log list, its filters and facets (300 / 500 ms); the webhook delivery log with its filters
(300 ms); and three reads with an API key (the same budgets as with a session). Each entry names its principal
(`as`: `viewer`, `manager` = the demo Asset manager, `owner` = the demo Owner signed in with the demo TOTP secret,
`apikey` = a key the owner creates for the run and revokes at the end). The reports and the overview run with
**2 connections** (`connections` in the budgets file): their budget is per request and each statement reads the
whole organisation, so 10 at once measure the runner's CPUs (B.76: p95 0.8-1.2 s with Postgres capped at 4 CPUs,
0.17-0.23 s at 2 connections). The workflow starts the stack with `RATE_LIMIT_PER_MINUTE=1000000` so the API-key
entries are not answered `429` (the limiter still counts each request). `PERF_ONLY=<regex>` runs a subset.

The later budgets of the backlog (check-out, scan resolve, the 500-label PDF, import throughput and dry run,
and a location-scoped user's access) are measured in process by M2-OPS-01, see the next section.
The backlog measures on **two tenants of 50,000 assets each**: `scripts/ci/perf-seed.sh` inserts them (one
`INSERT .. SELECT generate_series` per demo tenant, idempotent, then `VACUUM ANALYZE`) and the workflow
sets `PERF_REQUIRE_REGISTRY=1` by default, so a registry endpoint that cannot be measured fails the night
instead of being skipped (set the repository variable `PERF_REQUIRE_REGISTRY=0` to skip them). On a slow
laptop use `PERF_BUDGET_SCALE=2`; never in CI.

Local run:

```bash
RATE_LIMIT_PER_MINUTE=1000000 COMPOSE_PROJECT=atperf KEEP_STACK=1 scripts/ci/compose-smoke.sh
COMPOSE_PROJECT=atperf scripts/ci/perf-seed.sh                       # 2 x 50,000 + M5 data (PERF_ASSETS=2000 PERF_M5=0 for a quick run)
PERF_REQUIRE_REGISTRY=1 PERF_BASE_URL=http://127.0.0.1:3000 node scripts/ci/perf-check.mjs
docker compose -f docker-compose.yml -f docker/compose.ci.yml -p atperf down -v
```

### In-process performance suites (apps/api/test/perf): `PERF`

The registry, custody, global search, scoped access, label, import and stocktake suites (`registry-perf.e2e.test.ts`,
`labels-perf.e2e.test.ts`, `import-perf.e2e.test.ts`, `stocktake-perf.e2e.test.ts`) measure through `app.inject` (labels: the `label.render`
handler as the worker runs it) and run in the ordinary API e2e job too, where six test files share one database
and a loaded machine can push a p95 to several times its budget while the same test passes alone. They
therefore **record** their numbers (the table printed at the end of the run, `test-results/registry-perf.json`,
`labels-perf.json`, `import-perf.json`, `stocktake-perf.json`) and assert only a generous sanity ceiling (10 times the budget) unless the
environment variable `PERF` is set. The `perf.yml` workflow runs `pnpm --filter @assettracker/api test:e2e test/perf`
(without the two import suites, four files at once) and then the two 100,000-row import suites one at a time
(`E2E_MAX_WORKERS=1`, AUDIT B.92: their throughput gate assumes the machine to itself; next to each other and to the
other files they measured the runner) against its stack with `PERF=1` (and `IMPORT_PERF_ROWS=100000`), which enforces the real budgets, then
`scripts/ci/perf-summary.mjs` writes the job summary and the JSON files are uploaded with `perf-results.json` (90
days). To enforce them locally: `PERF=1 pnpm --filter @assettracker/api test:e2e test/perf` on a quiet machine.

Budgets (all p95, on 2 x 50,000-asset tenants where it applies) and the numbers of the M2-OPS-01 run on
2026-11-25 (`PERF=1`, direct to Postgres 18 of a compose stack, a developer machine shared with two other
stacks that were idle during the run; one run, so a few ms of noise either way):

| Budget                                                              | Limit                | Measured p95                                   |
| ------------------------------------------------------------------- | -------------------- | ---------------------------------------------- |
| Asset list (default page; worst of 15 list shapes)                  | < 500 ms             | 12.9 ms (worst: sort=location + assigned=true, 216 ms) |
| Search (global, exact tag / word)                                   | < 200 ms             | 42.2 / 60.0 ms (2 characters: 60.8 ms)          |
| Tag lookup `?tag=` / scan resolve by label code / by tag            | < 150 ms             | 10.2 / 10.8 / 10.1 ms                           |
| Check-out (custody; transfer 36 ms, check-in 38 ms)                 | < 300 ms             | 26.1 ms                                         |
| Scoped user, one site (~18% of the tenant): list / search / lookup / scan | 500 / 200 / 150 ms | list 43.5 ms (worst shape), search 34.5 ms, lookup 16.7 ms, scan 16.5 ms |
| Scoped user, one room (<1%): list / search / lookup / scan          | 500 / 200 / 150 ms   | list 20.8 ms, search 25.2 ms, lookup 20.1 ms, scan 20.6 ms |
| 500-label PDF, QR + Code128, 17 pages (5 runs)                      | < 30 s               | 1.94 s (p50 1.77 s)                             |
| Import commit throughput (100,000 rows, in process)                 | >= 10,000 rows/min   | 17,477 rows/min (343 s)                         |
| Dry run of 100,000 rows                                             | < 10 min             | 45.9 s (130,728 rows/min)                       |
| Asset list while an import commits                                  | < 500 ms             | 22 ms (18 ms idle)                              |
| Stocktake (M3-STK-01, 0.3.5): start of a 2,000-asset room / 200 scans / first page of not-counted items / completion of 1,800 missing | 2 s / p95 150 ms / 300 ms / 3 s | 101 ms / p95 27 ms / 34 ms / 1.0 s (`PERF=1`, 2026-12-02) |

The location-scoped predicate of ED-26 costs a few tens of ms on the first list page (43 ms against 13 ms
unscoped) and nothing measurable on lookups; it is well inside every budget.

The stocktake suite runs on its own tenant of 2,000 assets in one room (not the 2 x 50,000 tenants): the start
snapshots them in one statement, the 200 scans are one keyed request each as the phone sends them, and the
completion turns the 1,800 never-scanned assets into missing with Ignore. `scripts/ci/perf-summary.mjs` prints
its line in the job summary; `stocktake-perf.json` is uploaded with the other results.

## 5. Compose smoke test (M1-CI-04)

`scripts/ci/compose-smoke.sh` is the same script CI runs. It builds the api image once if missing
(`BUILD_IMAGE=auto`), starts `docker-compose.yml` plus `docker/compose.ci.yml` (which points every role at
the one prebuilt image and removes the `build:` sections), waits for `/readyz`, checks the public API and
the ops port, waits for worker and scheduler to be healthy and tears the stack down (also on failure, after
printing service status and the last log lines). Host ports follow the same variables as compose
(`API_PORT`, `POSTGRES_PORT`, ...), so it can run next to another stack:

```bash
COMPOSE_PROJECT=smoke2 API_PORT=3130 POSTGRES_PORT=5533 PGBOUNCER_PORT=6532 MAILPIT_SMTP_PORT=1125 \
  MAILPIT_UI_PORT=8125 MINIO_PORT=9100 MINIO_CONSOLE_PORT=9101 scripts/ci/compose-smoke.sh
```

The backlog also asks for "one authenticated API call". The smoke test proves the auth guard (an
unauthenticated call is 401); the authenticated call arrives with the Compose Playwright suite
(M1-WEB-11), and the perf job already logs in as the demo viewer.

`/metrics` (M1-OPS-01): the Prometheus endpoint is served only by the internal ops server (`OPS_PORT`
9464, `OPS_HOST` 0.0.0.0 inside the container). Compose does not publish it for any role and the smoke test
fails if it is published or if the public listener serves `/metrics`. Scrape it from inside the Compose
network or a sidecar.

Hardening (ED-92, AUDIT B.119): the smoke test also asserts that api, worker and scheduler run as `node` with a
read-only root filesystem, every capability dropped (`CapEff` 0) and `no-new-privileges`, cannot write `/app` and can
write `/tmp` (a tmpfs; the worker's is a volume), and that `migrate` ran the same way.

## 6. What cannot be verified before the repository is on GitHub

Everything in the workflows was linted with `actionlint` and each command was run locally, but these only
run on GitHub: the `services:` containers and the runner's host-gateway PgBouncer wiring, `actions/cache`
and `type=gha` Docker caching, artifact hand-over between jobs, GHCR login and push, CodeQL (and whether the
plan includes it), Dependabot parsing of the config (check Insights, Dependency graph, Dependabot after the
first push), the gitleaks pull-request range scan, branch protection and CODEOWNERS (needs `@OWNER`
replaced), the real pipeline time against the 15 minute target, and the Trivy database download (GitHub
runners share rate limits on `mirror.gcr.io`; the daily cache key keeps it to one pull a day).

## 7. Migration classifier and upgrade test (M4-REL-03, ED-64)

**Classifier** (`node apps/api/scripts/migration-classifier.mjs`, a step of `Lint, typecheck, test, build`, under a
second): replays every migration into a schema model and classifies each statement of the migrations numbered after
0260 as expand, contract, data or unknown. An unmarked contract or unknown step, an invalid `-- contract:` marker,
`CONCURRENTLY` in a transactional file and a table rewrite fail the job with the reason and how to split the change
(rules and examples: [developer-guide.md](developer-guide.md), "Writing migrations: expand and contract"). The step
before it fetches the release tags (`git fetch --depth=1 origin '+refs/tags/v*:refs/tags/v*'`), because a contract
marker is checked against them. `--all` prints the report on every migration (0001-0260 were classified once, AUDIT
B.61), `--verbose` every statement, `--json` the same as JSON. Unit tests: `apps/api/src/db/migration-classifier.test.ts`.

**Upgrade test** (`scripts/ci/upgrade-test.sh`, manual workflow `upgrade.yml`; not a required check, because it
builds two images, about 10 minutes): builds the previous release (newest `v*` tag, or `FROM_REF`) from `git archive`,
migrates and demo-seeds with it and runs the custody smoke (`scripts/ci/upgrade-smoke.mjs`: `/readyz`, `/v1/health`,
sign in as the demo Asset Manager, list assets and people, check an asset out to a person and in again) as a
baseline; applies this checkout's migrations (no seed) while the old roles keep running; runs the smoke against the
old api that kept running and after a restart, and checks that the old worker and scheduler stay healthy; replaces the
roles with the new image and runs the smoke again; `down -v` always. Locally, with your own project and ports:

```bash
COMPOSE_PROJECT=atrel ENV_FILE=ports.env scripts/ci/upgrade-test.sh    # ports.env: API_PORT=63300, POSTGRES_PORT=..., ...
```

A red run means a migration broke the previous release (split it), or the release being upgraded from has a known
contract with this one (0.3.6 to 0.4.0: migration 0240, AUDIT B.61); the run turns green once 0.4.0 is tagged.

## 8. Contract, developer docs and UI-API parity (M5-API-03..05, ED-76)

Three gates keep the API, its documentation and the screens in step. All three are data-driven from
`docs/engineering/openapi.yaml`, so a new operation is covered without editing a test.

### Contract and developer docs are current (`Lint, typecheck, test, build`)

The step "Contract and developer docs are current; UI-API parity" fails when a generated file was not regenerated
after a change of `docs/engineering/tools/gen.mjs`:

| Check                                                    | Fix                                                         |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| `openapi.yaml` differs from what `gen.mjs` makes          | `node docs/engineering/tools/gen.mjs docs/engineering/openapi.yaml` |
| `docs/API.md` is stale                                    | `node docs/engineering/tools/gen-api-md.mjs`                 |
| `docs/developers/errors.md` (error catalogue) or the Postman collection is stale | `node docs/engineering/tools/gen-dev-docs.mjs` |
| `packages/api-client/src/generated/schema.ts` is stale (the package's unit test) | `pnpm --filter @axemtra/api-client generate` |

The next step, "API reference (lint and HTML build)", lints the contract with Redocly (`@redocly/cli@2.79.0`, through
`npx`; the recommended rules also validate every example against its schema) and builds the self-contained HTML
reference (`node docs/engineering/tools/build-api-reference.mjs` -> `build/api-reference/index.html`), kept as the
`api-reference` artifact for 7 days. It is not published anywhere.

The API unit test `apps/api/src/openapi/examples.test.ts` checks that every operation has a curl sample, every JSON
request body and success answer an example that is valid against its schema (request examples use declared, writable
fields only), every problem code a fix text, and that no example looks like a real key or secret.

### UI-API parity (`scripts/ci/ui-api-parity.mjs`)

**The rule:** every action the web app can perform is a documented API operation. Nothing on a screen may call an
endpoint the contract does not describe, so a script with an API key can do whatever a person can do on screen.

The list of UI actions is **derived from the code**, so it cannot drift: the script reads every call the web app makes
through the typed client (`http().GET('/v1/...')`, `.POST(...)`, ... in `apps/web/src`, tests and mocks excluded;
a path may also be a `const` of the same file) and every plain file download (`download('/v1/...')`,
`fetch('/v1/...')`), and matches each to an operation of the contract. The result is the manifest
`apps/web/src/lib/ui-actions.ts` (operationId, method, path, the files that call it). The web app type-checks each
`operationId` against the generated client (`keyof operations`), and a web unit test checks the manifest's files exist.

CI fails when:

- a web API call has no OpenAPI operation (add it to `gen.mjs`, or do not call it);
- a typed call builds its path at run time (use the path template);
- the manifest is stale (a call was added, moved or removed): run `node scripts/ci/ui-api-parity.mjs --write` and
  commit `apps/web/src/lib/ui-actions.ts`;
- a manifest action names an operation the contract no longer has.

`node scripts/ci/ui-api-parity.mjs --report` also lists the operations no screen calls (API only, not an error: the
mobile sign-in, API keys until their screen, health and version, ...). At 0.5.5: 271 web actions over 301 operations,
no gap.

### API conformance suite (`apps/api/test/conformance`, part of the API e2e jobs)

`conformance.e2e.test.ts` walks every operation of the contract against the real app and database (direct and through
PgBouncer, like every e2e suite) and checks the conventions generically, from the contract's own metadata:

| Check                 | What every operation it applies to must do                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| unauthenticated       | no credential: `401`, `application/problem+json` with `type` = `<base>/<code>`, `title`, `status`, `code`, `request_id` = the `X-Request-Id` header |
| forbidden             | a Viewer on an operation whose `x-permission` a Viewer lacks: `403 forbidden`                              |
| notFound              | an unknown id in the path: `404` with a code documented for it                                            |
| validation            | the example body with its first field of the wrong type: `422 validation`, `errors[]` pointing at that field |
| malformedJson         | a body that is not JSON: `400 bad-request`                                                                 |
| create                | every create succeeds with the contract's own example (example ids replaced by records the suite made); with an `Idempotency-Key` the retry replays the answer (`Idempotent-Replayed: true`, same id) and the same key with another body is `422 idempotency-key-reuse` |
| idempotencyRequired   | an operation that requires `Idempotency-Key`, sent without: `400 idempotency-key-required`                |
| pagination            | every list: `limit=0` and one above its maximum are `400` (pointer `query:limit`), a garbled cursor is `400`, pages of 2 followed to the end with no row twice, `has_more` agreeing with `next_cursor`, the same first page on a second read |
| etag                  | every single-resource GET answers a weak `ETag`; its PATCH and DELETE without `If-Match` are `428`, with a stale one `412` and change nothing; a PATCH with the right one answers a new `ETag` |
| bulk                  | `ids` of unknown records: `200`, one result per id in order (`404`, or `422` with a pointer into `ids` when the id is in the body) and a summary; 101 ids: `4xx` |
| audit / outbox        | every write that succeeded wrote an audit row with its request id; every create an outbox event            |
| statuses              | every status the walk provoked is documented for its operation (the contract observer)                    |

Operations a check cannot reach generically are listed, with the reason and the suite that covers them instead, in
`apps/api/test/conformance/exemptions.ts`; the suite fails on an entry that names no operation. A list or
single-resource GET whose path the suite cannot point at a record fails (make its parent creatable by example, or add
an exemption). The suite takes about 10-25 s per mode and needs no extra service.

## 9. DAST: OWASP ZAP (M6-SEC-03, ED-92)

`scripts/ci/dast.sh` is the same script the `DAST` workflow runs (on demand only; not on pull
requests, because the API scan takes up to an hour). It needs Docker and Node only:

1. builds the api image and the production web image (`apps/web/Dockerfile` target `runtime`) when missing,
2. starts `docker-compose.yml` + `docker/compose.ci.yml` with the `static` profile (the demo seed, DEV credentials,
   every service hardened as in production, the per-organisation rate limit off),
3. **baseline scan** (`zap-baseline.py`: spider and passive rules) of the web image at `http://web-static:8080/`,
4. **API scan** (`zap-api-scan.py`: passive and active rules) of every operation of `docs/engineering/openapi.yaml`
   against the api, with an API key of the demo Owner made at run time (`scripts/ci/dast-api-key.mjs`, all 49
   permissions a key may hold), then checks that the API is still ready,
5. tears the stack down (`KEEP_STACK=1` keeps it).

ZAP is `ghcr.io/zaproxy/zaproxy:2.17.1` pinned by digest in the script; bump it on purpose and only to an image at
least 14 days old. **Triage**: every rule that ever reported is listed in `docker/zap/baseline.conf` or
`docker/zap/api.conf` with IGNORE and the reason, or fixed in the code with a test. Any other finding is a WARN and
fails the run: fix it, or add the rule with its reason (a rule id covers all of that rule's alerts). Reports (HTML,
JSON, Markdown) are the workflow's artifact, locally in `dast-report/` (ignored by git, never committed).

Locally, next to another stack (own project and ports, see section 5):

```bash
COMPOSE_PROJECT=dast2 ENV_FILE=/path/to/ports.env DAST_API_MINUTES=20 scripts/ci/dast.sh
```

`DAST_SCANS=baseline` or `api` runs one scan. Never point it at a real installation.

## 10. Actions minutes: what runs when, and the long suites on your own machine

The repository is meant to be private on the Free plan: about 2,000 Actions minutes a month, and 500 MB of storage
shared by Actions artifacts and private packages (GitHub does not bill Container registry storage today).

| When | What runs | Runner minutes (estimate) |
| --- | --- | --- |
| Pull request | `Lint, typecheck, test, build`, `Website e2e (apps/site)`, `Dependency audit`, `Secret scan` | about 17 (11 + 4 + 1 + 1) |
| Push to `main`, repository public | everything in `ci.yml` except publishing, plus audit and secret scan (ED-113) | free |
| Push to `main`, repository private | as a pull request | about 17 |
| Daily | `security.yml` (audit and secret scan) | about 2 |
| Tag `v*` | everything in `ci.yml`, then the images are pushed | about 150 |
| "Run workflow" (`full`, `publish`) | the same; untick `publish` to only test | about 150 |
| By hand only | `perf`, `dast`, `upgrade`, `loadtest`, `GHCR clean-up` | 15-90 each |

**The long suites locally:** `scripts/ci/local-full.sh` (Git Bash with Docker Desktop) runs the commands of the long
jobs, stops at the first failure and prints a PASS / FAIL summary; `--list` shows the stages, and stage names as
arguments run only those (`image` before `compose-smoke`, `web-e2e-real` and `image-scan`). Its containers and compose
projects are named `atfull-*`, on ports 47300-47399 (`LOCAL_FULL_PORT_BASE` moves
them); it removes only those. It does not touch the development stack.
Change a job in `ci.yml` and this script together.

**Releasing and deploying:** push the release tag (`git tag v0.8.13 && git push origin v0.8.13`), wait for the green
run, put the commit id (40 characters) into the server's `IMAGE_TAG`. Without a release: Actions > CI > Run workflow on
`main`. A push to `main` runs the long jobs (public repository) but never publishes images.

**Old images:** Actions > GHCR clean-up > Run workflow. It keeps the newest 3 versions of each image and lists the rest;
untick `dry_run` to delete. First put the commit ids the server runs into the repository variable `GHCR_KEEP_TAGS`,
above all `DB_IMAGE_TAG`, which stays old for many releases. The clean-up needs the repository to have the Admin role
on each package (package settings, "Manage Actions access").
