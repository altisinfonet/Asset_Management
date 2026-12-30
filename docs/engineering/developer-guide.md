# Developer guide

For people (and agents) working in this repository. The README is the five-minute version; this is the
reference: setup per operating system, ports, environment, commands, the test modes, and recipes for the
two things you will do most (a tenant table, a route). CI is described in [`ci.md`](ci.md); the security
reasoning in [`threat-model.md`](threat-model.md) and [`auth-security.md`](auth-security.md).

Placeholder used in docs: the repository owner is written `@OWNER` (replace it with the real GitHub
handle in `.github/CODEOWNERS`).

## 1. Setup

You need: Node 24 LTS (`.nvmrc`; the minimum is 22.13), Corepack (ships with Node 24), Docker with
Compose v2.24 or newer, Git. pnpm is **not** installed globally: the root `package.json` pins it
(`"packageManager": "pnpm@12.21.0"`) and Corepack provides exactly that version.

### Windows 10/11

1. Install **Git for Windows** (it provides Git Bash; the repo scripts under `scripts/ci/` are bash),
   **Docker Desktop** (WSL 2 backend) and a Node version manager (`nvm-windows` or `fnm`), then
   `nvm install 24 && nvm use 24`.
2. Enable Corepack **once from an elevated terminal** (it links `pnpm.cmd` into the Node directory):
   `corepack enable`. Without elevation use a user directory instead:
   `corepack enable --install-directory "%USERPROFILE%\bin"` and put that folder first on `PATH`.
3. Clone with Git's default line-ending handling; the repo has `* text=auto eol=lf` in `.gitattributes`
   so scripts keep LF. If a shell script fails with `$'\r': command not found`, the checkout converted
   line endings: `git config core.autocrlf false`, re-clone.
4. In Git Bash prefix Docker commands that contain Unix paths with `MSYS_NO_PATHCONV=1` (see
   troubleshooting). PowerShell needs no prefix.
5. Docker Desktop: give it at least 4 GB of memory (Postgres, PgBouncer, MinIO and the API images).

### macOS

`brew install --cask docker` (or Colima: `brew install colima docker docker-compose && colima start`),
`brew install nvm` or `fnm`, `nvm install 24`, `corepack enable`. Apple silicon runs the same images
(`linux/arm64`); the pinned base image digest in `apps/api/Dockerfile` is multi-arch.

### Linux

Install Docker Engine plus the Compose plugin (`docker compose version` must work and be 2.24 or newer),
add yourself to the `docker` group, install Node 24 with `nvm` or your package manager, `corepack enable`
(use `sudo corepack enable` if Node lives in a root-owned prefix).

### First run

```bash
corepack enable
pnpm -v                                   # must print 12.21.0
pnpm install
pnpm turbo run lint typecheck test build  # what CI runs, plus `pnpm format:check`
docker compose up -d --build              # postgres 18, pgbouncer, mailpit, minio, migrate, api, worker, scheduler
curl http://localhost:3000/readyz
curl http://localhost:3000/v1/health
```

Demo data: the compose `migrate` service runs with `SEED_DEMO_DATA=true` and creates the tenants
**Acme** and **Globex** (4 users and 50 assets each). Every demo user signs in with the dev password
`Demo-Passw0rd-2026`, for example `viewer@acme.example` or `admin@globex.example`. The Owner
(`owner@acme.example`) has MFA enrolled; its TOTP secret is `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`
(`apps/api/src/auth/demo-credentials.ts`). Dev and demo only: the seed refuses `NODE_ENV=production`.

## 2. Ports

| Port | Service                | Notes                                                                                       |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------- |
| 3000 | api                    | `GET /readyz`, `/healthz`, `/v1/health`, `/v1/version`; override with `API_PORT`            |
| 3001 | web (profile `web`)    | Next.js dev server with hot reload, proxies `/v1` to the api; `WEB_PORT`                    |
| 5433 | postgres 18 (direct)   | host port; container 5432. Roles `postgres`, `app_owner`, `app_user`, `app_operator`, `app_identity`, `app_retention`, password `dev` ([database-roles.md](database-roles.md)); `POSTGRES_PORT` |
| 6432 | pgbouncer              | transaction pooling; `app_user`, `app_operator` (ED-58), `app_identity` (ED-61) and `app_retention` (ED-62), each its own pool, never the owner. `PGBOUNCER_PORT` |
| 1025 | mailpit SMTP           | `MAILPIT_SMTP_PORT`                                                                         |
| 8025 | mailpit UI and API     | http://localhost:8025, API at `/api/v1/...`; `MAILPIT_UI_PORT`                              |
| 3005 | website (`apps/site`)  | `pnpm --filter @assettracker/site dev` or `serve` (not in compose)                           |
| 3006 | docs (`apps/docs`)     | `pnpm --filter @assettracker/docs dev` or `serve` (not in compose; ADR 0013)                 |
| 9000 / 9001 | minio, console  | `minioadmin` / `minioadmin-dev`; `MINIO_PORT`, `MINIO_CONSOLE_PORT`                         |
| 9464 | ops server (internal)  | `/metrics` (all roles), `/healthz` + `/readyz` (worker, scheduler). **Never published**: inside the container network only |

5433 instead of 5432 is deliberate (a local Postgres usually owns 5432). CI uses 5432 for its service
container. Copy `.env.example` to `.env` to change host ports. To run a second stack next to the first
use another project name and other host ports: `docker compose -p other up -d` with `API_PORT=...` etc.

## 3. Environment variables

`.env.example` documents all of them. The ones you touch:

| Variable                               | Used by                | Meaning                                                                                                   |
| -------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                         | api, worker, scheduler, tests | Runtime role `app_user` (non-owner, NOBYPASSRLS), normally THROUGH PgBouncer (`...@localhost:6432/app`)  |
| `MIGRATOR_DATABASE_URL`                | migrate, scheduler, tests, CLI | Owner `app_owner`, **direct** to Postgres (`...@localhost:5433/app`), never through the pooler    |
| `MAINTENANCE_DATABASE_URL`             | scheduler              | Owner credentials for partition rotation, direct. The only long-running role that holds them             |
| `IDENTITY_DATABASE_URL`                | api and scheduler (required), tests, CLI `tenant:create` / `seed` | The sign-in role `app_identity` (ED-61): passwords, sessions, phone tokens, MFA, throttling, reset and invitation tokens; through PgBouncer (`...@localhost:6432/app`). `app_user` can no longer read those tables. The e2e suite derives it from `DATABASE_URL` (user `app_identity:dev`) when unset; CI sets it. Runbook: [database-roles.md](database-roles.md) |
| `RETENTION_DATABASE_URL`, `AUDIT_LOG_RETENTION_MONTHS`, `ASSET_HISTORY_RETENTION_MONTHS` | scheduler, CLI `tenant:purge` / `person:erase` / `retention:run`, tests | The retention role `app_retention` (ED-62), through PgBouncer; the daily partition job drops the months past 36 / 84 (minimum 12). Unset on the scheduler = the drop is skipped (logged). The e2e suite derives the URL from `DATABASE_URL` (user `app_retention:dev`). Runbook: [database-roles.md](database-roles.md) |
| `RETENTION_SESSION_DAYS`, `RETENTION_SECURITY_EVENT_MONTHS`, `RETENTION_OPERATOR_AUDIT_MONTHS`, `RETENTION_NOTIFICATION_MONTHS`, `RETENTION_SUPPORT_REQUEST_MONTHS`, `RETENTION_SIGNUP_DAYS`, `RETENTION_BATCH_SIZE` | scheduler, CLI `retention:run` | 0.8.5 (ED-93): retention of sessions (90 days after they ended), the security log (12), the operator audit (24), notifications (12), support messages (24 months) and sign-ups (30 days); proposals to confirm with the lawyer |
| `LEGAL_TERMS_VERSION`, `NEW_LOGIN_KNOWN_DEVICE_DAYS`, `NEW_LOGIN_MAILS_PER_HOUR` | api | 0.8.5 (ED-93): the Terms version recorded at sign-up (a date); the New sign-in email: a device unseen this many days (90), at most this many mails an hour (3, 0 = off) |
| `OPERATOR_DATABASE_URL`                | api, worker, scheduler, tests | Operator console role `app_operator` (ED-58), through PgBouncer (`...@localhost:6432/app`); unset on the api = console off. The worker and the scheduler read the console's Settings with it (ED-101) and store the usage counts (ED-96). The e2e suite derives it from `DATABASE_URL` (user `app_operator:dev`) when unset; CI sets it. Runbook: [operator-console.md](operator-console.md) |
| `ADMIN_DATABASE_URL`                   | e2e (full run)         | Superuser (`postgres`) for the isolation catalogue probes (tenant visibility, foreign keys) and one schema-lint fixture; without it those skip. Required for a full run (CI, merge check) |
| `ISOLATION_MODE`                       | e2e                    | `direct` or `pooled` (labels the suite and selects the negative control)                                  |
| `POOLED_ONE_URL`                       | e2e, pooled mode       | `app_user` on the `app_one` PgBouncer alias (`pool_size=1`) for the negative control                      |
| `SMTP_URL`, `MAIL_FROM`                | api, worker            | `smtp://localhost:1025` for Mailpit                                                                       |
| `MAILPIT_API_URL`                      | e2e                    | `http://localhost:8025`; with `SMTP_URL` it enables the mail e2e block                                    |
| `JOBS_SCHEMA`                          | worker, scheduler, e2e | pg-boss schema. Default `pgboss`; the e2e config forces `pgboss_e2e`                                      |
| `STORAGE_DRIVER`, `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY[_FILE]`, `S3_CREATE_BUCKET` | api, worker | Object storage (M2-FILE-01): `s3` (MinIO / S3) or `local` (`FILES_LOCAL_DIR`, public base `FILES_BASE_URL`). Default: `s3` when `S3_ENDPOINT` is set. Compose points them at MinIO. Upload URLs sign `If-None-Match: *` (the URL creates the object once; security review 2026-12-16): AWS S3, Cloudflare R2 and MinIO honour it; the bucket's CORS rule must allow the request headers `content-type` and `if-none-match` |
| `CLAMD_HOST`, `CLAMD_PORT`, `SCAN_REQUIRED` | worker (and e2e)   | ClamAV daemon for upload scans. `SCAN_REQUIRED=false` marks uploads clean unscanned when no scanner is configured (default `true`: stay `pending`). **Every clamd** (dev compose, CI, the Cloud server) runs with `StreamMaxLength 105M`, `MaxFileSize 105M`, `MaxScanSize 210M`, **`AlertExceedsMax yes`** and **`AlertEncryptedArchive yes`** (the image's `CLAMD_CONF_<name>` variables): without the alerts a file clamd cannot scan to the end (nested deeper than MaxRecursion, more than MaxFiles entries) is answered `OK` and marked clean (security review 2026-12-16). `AlertEncryptedDoc` stays off: password-protected PDFs are common |
| `OUTBOUND_TIMEOUT_MS`, `WEBHOOK_TIMEOUT_MS` | worker | The **total** deadline of one outbound request (connect, headers and the whole body): Snipe-IT 30 s (a file download included), a webhook attempt 10 s; a webhook attempt is POSTed with no database transaction open |
| `SNIPEIT_MAX_STAGED_RECORDS`, `SNIPEIT_MAX_STAGED_BYTES` | worker | Ceilings of what a Snipe-IT run stages, above the plan's own limits (records of one kind: the plan's import rows; staged bytes of the organisation: its file storage): 1,000,000 records per run, 512 MiB per organisation |
| `FILES_UPLOAD_URL_TTL_SECONDS`, `FILES_DOWNLOAD_URL_TTL_SECONDS`, `FILES_MAX_BYTES_CEILING` | api | Presigned URL lifetimes (600 s / 120 s) and the hard upload ceiling (100 MiB) over the per-plan caps |
| `FILES_PENDING_PICTURE_MAX_AGE_SECONDS` | worker | ED-48: a picture uploaded through a Photo field and never saved as the picture is deleted by the attachment sweep after this long (86400 s = 24 h) |
| `SCAN_RESOLVE_MAX_MISSES`              | api                    | Scan-resolve misses per principal and throttle window before `429` (default 60, M2-TAG-01)              |
| `MASTER_KEY_FILE` (or `MASTER_KEY`)    | all roles              | Envelope-encryption master key, 32 random bytes base64. Compose mounts the dummy `docker/secrets/master_key.dev`. Production refuses to start without one; dev falls back to an ephemeral key |
| `TRUST_PROXY`                          | api                    | Default `false`. Set the proxies' addresses behind a load balancer; never `true` on a reachable API       |
| `OPS_PORT`, `OPS_HOST`, `OPS_ENABLED`  | all roles              | internal ops server; 9464 / 0.0.0.0 / on                                                                  |
| `OTEL_EXPORTER_OTLP_ENDPOINT`          | all roles              | tracing is off until set                                                                                  |
| `WEB_BASE_URL`, `TENANT_HOST_SUFFIX`   | api                    | invitation and reset links; optional per-tenant hostnames                                                 |
| `SESSION_COOKIE_SECURE`                | api                    | Default `true`: cookie `__Host-at_session` with `Secure`. `false`: `at_session` without `Secure` (plain HTTP from a LAN address). **Dev only**: refused at start-up when `NODE_ENV=production` (ED-30) |
| `DEV_ALLOWED_ORIGINS`                  | web dev server         | Comma list of hosts/IPs allowed to load the Next dev server from another device (`allowedDevOrigins`); not used by the static build |
| `NEXT_PUBLIC_SITE_URL`                 | web build, web dev server | The public website the Help page links the guides to (`${NEXT_PUBLIC_SITE_URL}/help/<slug>/`, ED-83). Inlined at **build** time: set it for the production export (Coolify build environment), e.g. `https://axemtra.com`. Default `http://localhost:3005` (the local site) |
| `NEXT_PUBLIC_DOCS_URL`                 | web build, web dev server | The documentation site (apps/docs, ADR 0013). Set: the Help page links the guides to `${NEXT_PUBLIC_DOCS_URL}/guides/<slug>/`; empty (default): to the website's `/help/<slug>/`. Build time, like `NEXT_PUBLIC_SITE_URL`. The website's own switch is `NEXT_PUBLIC_SITE_DOCS_URL` (`apps/site/site.config.ts`), the docs site's settings are `NEXT_PUBLIC_DOCS_*` (`apps/docs/docs.config.ts`), the phone app's `EXPO_PUBLIC_DOCS_URL` |
| `BRANDING_API_URL`                     | the servers of the website and the docs site (`serve-static.mjs`) | Released in 0.8.9 (ED-103): the API's address as these servers reach it, for the operator's logo and tab icon. Read at start (run time, not build time). Coolify: `http://api:3000`; `pnpm serve`: `http://localhost:3000` when not set; empty = the built-in look. `next dev` always shows the built-in look |
| `SEARCH_NOINDEX`                       | the servers of web, site and docs (`serve-static.mjs`) | Released in 0.8.10 (ED-104): `true` = every answer carries `X-Robots-Tag: noindex, nofollow`, so search engines do not list a test server. Default off; read at start. `robots.txt` stays as it is on purpose: a crawler that may not fetch a page never sees the header |
| `DATABASE_NETWORK`                     | Coolify compose files  | Released in 0.8.10 (ED-104), **required**: the Docker network of the database resource, named by its Coolify resource id. pgbouncer, migrate and scheduler join it; `POSTGRES_HOST` is then `postgres` |
| `IMAGE_NAMESPACE`, `IMAGE_TAG`, `DB_IMAGE_TAG` | `deploy/coolify/small-server*.yml`, `build-images.sh` | Released in 0.8.10 (ED-104): where the ready images are (`ghcr.io/<owner>/<repo>`) and which commit; the tags are required, there is no `latest` |
| `API_NODE_OPTIONS`, `WORKER_NODE_OPTIONS`, `SCHEDULER_NODE_OPTIONS` | Coolify compose files | Released in 0.8.10 (ED-104): `NODE_OPTIONS` of one container, for `--max-old-space-size` (MB) below a small memory limit. Empty (default): Node decides |
| `CPU_SHARES`, `OOM_SCORE_ADJ`, `PG_SHM_SIZE` | Coolify compose files | Released in 0.8.10 (ED-104): the weight when the CPUs are busy (Docker's default 1024; 512 on the small server), who is stopped first when the server runs out of memory (0; 500 there, 250 for the database), PostgreSQL's `/dev/shm` |
| `PAYMENT_PROVIDER`, `BILLING_PAYMENT_GRACE_DAYS`, `BILLING_DEBIT_LEAD_HOURS`, `BILLING_APPROVAL_LEAD_DAYS`, `BILLING_AFA_LIMIT_MINOR`, `BILLING_RETRY_HOURS`, `BILLING_DEFAULT_COUNTRY`, `BILLING_SUPPLIER_*`, `BILLING_SAC_CODE`, `BILLING_GST_RATE_BP`, `BILLING_INVOICE_PREFIX`, `BILLING_CREDIT_NOTE_PREFIX`, `API_PUBLIC_URL`, `PLAN_SOFT_LIMIT_DAYS`, `PLAN_SOFT_LIMIT_PERCENT`; development only `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET[_FILE]`, `RAZORPAY_WEBHOOK_SECRET[_FILE]` | api, worker, scheduler; CLI `billing:provider-import-env` | Card plans (ED-77, ED-85): `PAYMENT_PROVIDER` is a switch (`none`; `fake` or unset outside production adds the built-in fake provider); the providers and their keys are managed in the operator console; renewals, the automatic-debit limit and our GST invoices ([payments.md](payments.md)); the soft asset limit of paid card plans |
| `IP_COUNTRY_DB`                        | api                    | 0.8.3 (ED-88 amendment, AUDIT B.114): the path of DB-IP's "IP to Country Lite" CSV (plain or `.gz`), read once when the API starts; the country of a checkout's client address is location evidence of the payment ([payments.md](payments.md) section 6b). Not set (the default in development): every address is unknown and the card's country decides alone. Download or update it with `node scripts/ops/ip-country-update.mjs [target]` (default `./data/dbip-country-lite.csv.gz`; checks the file before replacing it), monthly, then restart the API. Licence CC BY 4.0: the attribution is in the README. The e2e suite uses `apps/api/test/billing/ip-country.fixture.csv` |
| `ACCOUNT_DELETION_GRACE_DAYS`, `ACCOUNT_DELETION_CONFIRM_HOURS` | api, scheduler | "Delete my account" (ED-80): days between a deleted account being switched off and its erasure by the scheduler's hourly `account.deletion-erase` job (7; the job needs `RETENTION_DATABASE_URL`), and how long the confirmation link of a login in another organisation works (72). A row the hourly run cannot erase is logged ("account erasure: some rows failed") and sent to error tracking; the other rows are still erased and it is tried again on the next run |
| `ORGANISATION_CANCEL_RETENTION_DAYS`, `ORGANISATION_PURGE_NOTICE_DAYS` | api, scheduler | Cancel organisation (ED-94): days a cancelled organisation's data is kept before the scheduler's daily `tenant.lifecycle` job purges it (30, 30-365, never below what the Privacy policy says; the operator may choose per organisation) and how many days before the purge its Administrators get the last notice (7). The purge needs `RETENTION_DATABASE_URL` on the scheduler |
| `STORAGE_CLEANUP_ENABLED` | worker, api | The storage clean-up after 12 months over the plan (ED-94, M6-TOPS-05). `false` (default): nothing is warned about or removed and the plan does not mention it. Switch on only once the Terms of Service state the rule (F-11) |
| `PUSH_ENABLED`, `EXPO_PUSH_API_URL`, `EXPO_ACCESS_TOKEN` (or `_FILE`) | api, worker | 0.8.5 (M6-MOBL-03, ED-95): phone notifications through Expo's push service; off unless `PUSH_ENABLED=true` (the phone then offers the setting). `EXPO_PUSH_API_URL` defaults to `https://exp.host/--/api/v2/push` (the e2e suite points it at `test/support/fake-expo-push.ts`); the access token only when Expo's enhanced push security is on |
| `GOOGLE_OIDC_CLIENT_ID`, `GOOGLE_OIDC_CLIENT_SECRET` (or `_FILE`), `MICROSOFT_OIDC_CLIENT_ID`, `MICROSOFT_OIDC_CLIENT_SECRET` (or `_FILE`), `MICROSOFT_OIDC_TENANT` | api | 0.8.7 (ED-98): Sign in with Google / Microsoft; each provider off until both its id and secret are set (`GET /v1/auth/federated/providers` lists the enabled ones, the web shows only their buttons). Redirect URIs `<WEB_BASE_URL>/auth/callback/google/` and `/auth/callback/microsoft/`. `MICROSOFT_OIDC_TENANT`: `common` (default), `organizations`, `consumers` or a directory id |
| `GOOGLE_OIDC_ENDPOINT_BASE`, `MICROSOFT_OIDC_ENDPOINT_BASE` | api (tests) | 0.8.7 (ED-98): point the provider's authorize, token and JWKS endpoints at `<base>/authorize`, `/token`, `/jwks` (the e2e suite's `test/support/fake-oidc.ts`); refused when `NODE_ENV=production` |
| `APP_REVIEW_TENANT_SLUG`, `APP_REVIEW_NIGHTLY_RESET` | scheduler, CLI | 0.8.5 (M6-MOBL-01, ED-95): the App Review demo organisation; with both set (and `RETENTION_DATABASE_URL`), `app_review.reset` resets it at 03:00 UTC. Create it with `pnpm --filter @assettracker/api cli demo:review-tenant` ([store-readiness.md](store-readiness.md) section 6) |
| `SALES_DEMO_TENANT_SLUG` | CLI | ED-110: the slug `demo:sales-tenant` uses without `--slug` (`sales-demo`). The console's button needs no setting: it goes by the organisation's mark ([runbooks/sales-demo.md](runbooks/sales-demo.md)) |
| `SERVICE_SETTINGS_REFRESH_SECONDS` | api, worker, scheduler | 0.8.8 (ED-101): how often each process reads the operator console's Settings again (default 20, at most 60). 0 = never read them, the environment alone applies: for tests, refused when `NODE_ENV=production` |
| `STORAGE_R2_ENDPOINT_BASE`, `STORAGE_S3_ENDPOINT_BASE` | api, worker, scheduler (tests) | 0.8.9 (ED-102): a stand-in (MinIO) for the address the server builds for Cloudflare R2 or Amazon S3; refused when `NODE_ENV=production` |
| `S3_SECOND_ENDPOINT` | e2e | 0.8.9 (ED-102): a second, separate MinIO (region `ap-south-1`, the same dev key) for the tests that switch the storage from one server to another. CI sets it |
| `SEED_DEMO_DATA`                       | migrate                | create Acme and Globex after migrating (refused in production)                                            |

The three static servers (`serve-static.mjs` of web, site and docs) send text answers (HTML, JS, CSS, JSON, SVG, XML,
the web manifest) of 1 KB or more as Brotli or gzip, as the request's `Accept-Encoding` allows, with
`Vary: Accept-Encoding` (`scripts/lib/compress.mjs`, AUDIT B.165). No setting, no proxy middleware needed. Answers of
the API, direct or through the web server's `/v1` proxy, are not compressed.

**Values the operator console can override** (Settings, ED-101; released in 0.8.8). The variable is the fallback: it
applies while the console has no value. **Never read these from the config in new code**: ask `ServiceSettings`
(`apps/api/src/service-settings`), or a change in the console does not reach your code.

| Variable | Console | Ask | Read by |
| --- | --- | --- | --- |
| `SMTP_URL`, `MAIL_FROM` | Email | the `MAIL_TRANSPORT` port (it picks the account and the sender for each mail) | the mail job, the billing and support mails, the internal `/status`, `plans:contract-check` |
| `SUPPORT_EMAIL` | General | `supportEmail` | sign-in and organisation mails, Contact support, `GET /v1/public/settings` (web and phone) |
| `SIGNUP_ENABLED` | General | `signupEnabled` | sign-up, Create an organisation, Sign in with Google / Microsoft |
| `BILLING_SUPPLIER_LEGAL_NAME`, `_ADDRESS`, `_GSTIN`, `_CIN`, `_STATE_CODE` | General | `company` (all or none) | invoices, the billing engine's tax |
| `GOOGLE_OIDC_CLIENT_ID`, `_SECRET`; `MICROSOFT_OIDC_CLIENT_ID`, `_SECRET`, `_TENANT` | General | `oidc(provider)` | Sign in with Google / Microsoft |
| `S3_*` (released in 0.8.9; ED-102) | Storage | the `STORAGE_ADAPTER` port, which follows the console by itself. **Never build an adapter of your own**: `storage/boundaries.test.ts` fails. Outside Nest: `createServiceStorage` | every upload, download, export, thumbnail, scan, purge and erasure; the CLI's file commands |

The logo and the browser tab icon (Branding) have no variable: without them the built-in ones show. The website and the
documentation site get them through `BRANDING_API_URL` (above).

**Commands that touch files** (`tenant:purge`, `person:erase`, `tenant:export`, `demo:review-tenant`, `demo:sales-tenant`; released in 0.8.9; since 0.8.14 also `retention:run`, which deletes invoice PDFs past their 8 financial years, ED-112)
first find out which storage is in force. They need `OPERATOR_DATABASE_URL` and the api's master key; without them they run
only when `DATABASE_URL` shows that no account is switched on, else they are refused. The scheduler container has all of it.

Secrets never go in compose files or the repo: `*_FILE` variants read a mounted file (Docker secret).
A real install generates its own key: `openssl rand -base64 32 > master_key && chmod 600 master_key`,
and **backs it up**, because encrypted data is unreadable without it.

## 4. Common commands

```bash
pnpm install                                   # frozen lockfile in CI: pnpm install --frozen-lockfile
pnpm turbo run lint typecheck test build       # the CI check (add --force to bypass the cache)
pnpm format                                    # prettier --write; `pnpm format:check` is the CI gate
pnpm --filter @assettracker/api test           # api unit tests
pnpm --filter @assettracker/api dev            # tsc watch + node --watch (needs DATABASE_URL etc. exported)
pnpm --filter @assettracker/web dev            # http://localhost:3001, /v1 proxied to :3000
pnpm --filter @assettracker/api migrate        # apply migrations as app_owner (needs MIGRATOR_DATABASE_URL, after a build)
pnpm --filter @assettracker/api schema:lint    # schema lint + role audit on the migrated database
pnpm --filter @assettracker/api db:pull        # regenerate prisma/schema.prisma from the migrated database
pnpm --filter @assettracker/api cli tenant:create --name "Acme" --admin-email admin@acme.example
pnpm --filter @assettracker/api cli demo:sales-tenant --email you@example.com   # the sales demo (ED-110); --reset, --new-password
pnpm seed                                      # demo tenants (idempotent)
docker compose run --rm migrate                # apply new migrations inside compose
docker compose --profile pooling run --rm pgbouncer-check
docker compose logs -f api worker              # follow logs
scripts/ci/compose-smoke.sh                    # what CI runs: up, wait for /readyz, probe, down
```

## 5. Running the e2e suites (each mode)

The database, SMTP and admin cases use `describe.skipIf(!env)`: with a variable missing they **skip and
the run is still green**. Set everything when you mean to run everything. With the compose stack up
(ports as in section 2):

```bash
export MIGRATOR_DATABASE_URL=postgres://app_owner:dev@localhost:5433/app
export ADMIN_DATABASE_URL=postgres://postgres:dev@localhost:5433/app
export SMTP_URL=smtp://localhost:1025 MAILPIT_API_URL=http://localhost:8025
# File pipeline (M2-FILE): MinIO for the S3 variants, clamd for the ClamAV variants of test/files
export S3_ENDPOINT=http://localhost:9000 CLAMD_HOST=localhost CLAMD_PORT=3310
# Storage settings (ED-102): a second MinIO. docker run -d --name minio-second -p 9100:9000 --user 0 \
#   -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin-dev -e MINIO_SITE_REGION=ap-south-1 \
#   chainguard/minio:latest server /data
export S3_SECOND_ENDPOINT=http://localhost:9100

# Direct: app_user -> Postgres
ISOLATION_MODE=direct DATABASE_URL=postgres://app_user:dev@localhost:5433/app \
  pnpm --filter @assettracker/api test:e2e

# Pooled: app_user -> PgBouncer, including the negative control (needs the app_one alias)
ISOLATION_MODE=pooled DATABASE_URL=postgres://app_user:dev@localhost:6432/app \
  POOLED_ONE_URL=postgres://app_user:dev@localhost:6432/app_one pnpm --filter @assettracker/api test:e2e
```

Prove nothing was skipped (what CI does): add `--reporter=default --reporter=json --outputFile.json=e2e.json`
to the command above, then `node scripts/ci/assert-no-skips.mjs apps/api/e2e.json`. A full run is about 570
tests in 43 files and takes two to three minutes per mode.

- **Parallelism is bounded on purpose.** Each test file boots its own app (connection pool, pg-boss pool), so the
  files in flight are the database clients. `vitest.e2e.config.ts` runs at most six files at once
  (`E2E_MAX_WORKERS` overrides) and gives each app a pool of 6. The dev/CI stack matches: PgBouncer
  `default_pool_size=16`, `max_client_conn=1000`, Postgres `max_connections=300`. At the vitest default (cores - 1)
  the suite opened 60+ pooled clients on a 4-connection pool and 300+ direct connections, so a busy machine
  produced 30 s timeouts, 500s and "remaining connection slots are reserved" errors in 8 to 22 files. After
  changing `pgbouncer.ini` run `docker compose restart pgbouncer`.

- The suite uses its own pg-boss schema (`pgboss_e2e`, provisioned by `test/support/global-setup.ts`), so
  it is safe to run while the compose `worker` and `scheduler` are up.
- Without a database the suite runs only what needs none. Without `MAILPIT_API_URL` the mail block
  skips; without `ADMIN_DATABASE_URL` the two isolation catalogue probes (every tenant table, every
  foreign key) and one schema-lint fixture skip. CI and the merge check set it (0 skipped).
- `test/files` always runs the local-filesystem storage driver with a fake scanner. `S3_ENDPOINT`
  (MinIO, bucket `e2e-files` is created; `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` default to the
  dev `minioadmin` pair) adds the S3 variant with real presigned URLs, and `CLAMD_HOST` / `CLAMD_PORT`
  the ClamAV variants (EICAR is detected by the real daemon). Without them those variants are not
  generated, so CI sets both.
- The isolation suite is a **gate for everything after M1-TEN**: do not weaken or skip a case to get a
  change through. If the negative control stops failing the way it should, the harness has gone blind.
- Web: `pnpm --filter @assettracker/web test` (unit) and `pnpm --filter @assettracker/web test:e2e`
  (Playwright against the mock-API static export; needs `playwright install chromium` once).
- Web against the **real stack** (M1-WEB-11): `docker compose up -d --build`, `pnpm --filter @assettracker/web build`,
  then `pnpm --filter @assettracker/web test:e2e:real` (Playwright project `real`, `apps/web/e2e-real`). It serves
  `out/` with `/v1` proxied to the API, signs in as `owner@acme.example` (password + TOTP computed from the demo
  secret, see `support.ts`) and reads invitation mail from Mailpit. Names carry a per-run suffix, so it can run again
  on the same database; a rerun inside the same 30 s TOTP step waits for the next step (replay protection).
- Performance: `scripts/ci/perf-seed.sh` (2 x 50,000 assets in the demo tenants) then `scripts/ci/perf-check.mjs`
  (see `docs/engineering/ci.md` section 4).

### Mailpit

Mailpit catches every outgoing mail: UI http://localhost:8025, REST API http://localhost:8025/api/v1/messages.
Invitation and password-reset mails appear there while you develop; the e2e mail tests read them through
the same API. Clear it with `curl -X DELETE http://localhost:8025/api/v1/messages`. Mail is sent by the
**worker** (a job queued in the same transaction as the business change), so if nothing arrives check
`docker compose logs worker` first.

### Open the app from another device on your network

Local development over plain HTTP, from `http://<LAN-IP>:3001` as well as `http://localhost:3001` (ED-30). The session
cookie is `__Host-at_session; Secure`, and a browser stores a `Secure` cookie over HTTP only on `localhost`, so on a LAN
address the sign-in succeeds but the cookie is dropped. `SESSION_COOKIE_SECURE=false` makes the API issue `at_session`
without `Secure` (a `__Host-` cookie requires `Secure`, so the name changes with it; only the active mode's name is read).

1. In `.env`: `SESSION_COOKIE_SECURE=false` and `WEB_BASE_URL=http://<LAN-IP>:3001` (mail links). Optional:
   `S3_PUBLIC_ENDPOINT=http://<LAN-IP>:9000` for attachments, `DEV_ALLOWED_ORIGINS=<LAN-IP>` for the Next dev server
   (`pnpm --filter @assettracker/web dev` or the compose `web` profile; `next.config.ts` `allowedDevOrigins`, dev phase only).
2. `docker compose up -d` (the api, worker and scheduler are recreated; no rebuild).
3. Serve the static build (`node apps/web/scripts/serve-static.mjs apps/web/out --port=3001 --proxy=http://localhost:3000`,
   it binds every interface) or start the dev server, and open `http://<LAN-IP>:3001`.
4. Windows firewall, inbound TCP 3001 on the Private profile (PowerShell as administrator):
   `New-NetFirewallRule -DisplayName "Asset Tracker web (dev)" -Direction Inbound -Protocol TCP -LocalPort 3001 -Action Allow -Profile Private`

The API refuses to start with `SESSION_COOKIE_SECURE=false` and `NODE_ENV=production`, and logs a warning at start-up
when it is off. The alternative that needs no switch is HTTPS (a TLS reverse proxy with a local certificate, such as
Caddy or `mkcert`), which is also the only option beyond a trusted network.

## 6. Resetting the database

```bash
docker compose down -v          # removes the pgdata and miniodata volumes: everything is recreated empty
docker compose up -d --build    # roles and extensions via docker/postgres/init, migrations, demo seed
```

Without deleting volumes, to start from an empty database but keep the containers:

```bash
MSYS_NO_PATHCONV=1 docker compose exec postgres psql -U postgres -d postgres -c "drop database app with (force)" \
  -c "create database app"
MSYS_NO_PATHCONV=1 docker compose exec -T postgres psql -U postgres -d app -v ON_ERROR_STOP=1 \
  -f /docker-entrypoint-initdb.d/01-roles.sql
docker compose run --rm migrate               # migrates and re-seeds the demo tenants
docker compose restart api worker scheduler    # they hold connections to the dropped database
```

Only the data plane, for working on the api outside Docker: `docker compose up -d postgres pgbouncer migrate`.
A database that was initialised by an older Postgres major (the `pgdata` volume layout changed in 18)
must be deleted with `down -v`, not reused.

## 7. Recipes

### Add a tenant table

Every table with tenant data is created in a migration through the conventions helpers; the schema lint
(runs in `migrate`, in CI and as `pnpm --filter @assettracker/api schema:lint`) fails the deploy if a
step is missing. See migration `0004_catalog.sql` for the pattern.

1. New file `apps/api/migrations/NNNN_name.sql` with the next free number (files are checksummed: never edit
   one that has been applied, add a new one).
2. `create table app.thing (id uuid primary key, tenant_id uuid not null references app.tenant (id), ...,
   created_at, updated_at, version integer not null default 1, unique (tenant_id, id))`. Ids are UUIDv7
   generated by the application, no database default. Foreign keys to other tenant tables are composite
   `(tenant_id, other_id)` so a row cannot point at another tenant (FK checks bypass RLS).
3. `select app.apply_tenant_conventions('app.thing');` (ENABLE + FORCE RLS, the `tenant_isolation` policy
   in the NULLIF form on `USING` and `WITH CHECK`, the version trigger, the DML grants for `app_user`).
   Or create the table with `app.create_tenant_table(...)`. Add at least one index that **leads with
   `tenant_id`**. Never grant on a partition, never `SECURITY DEFINER`, views use `security_invoker`.
4. A table that is deliberately not per tenant is classified `non-tenant` in the lint's classification
   list and needs a justification in review (the threat model lists the existing ones).
5. `docker compose run --rm migrate` (or `pnpm --filter @assettracker/api migrate`), then `schema:lint`, then
   `db:pull` and commit the regenerated `apps/api/prisma/schema.prisma` (CI fails on drift).
6. Add isolation cases for it in `apps/api/test/isolation` (two tenants with overlapping values, unset
   context gives 0 rows, a foreign `tenant_id` is refused with 42501).
7. **Expand/contract**: a migration must keep the previous release working. Adding tables, nullable columns
   and indexes is an *expand* and ships alone. Renaming or dropping a column, tightening a constraint or
   changing a type is a *contract*: first release writes both shapes and reads the new one, a later release
   removes the old one. Never rename in place, never drop in the same release that stops using it
   (`docs/03_system_architecture.md` 8.5, `docs/02_product_plan.md` 6.13). Long index builds use
   `-- migrate:no-transaction` with `CREATE INDEX CONCURRENTLY`. CI checks this with the migration classifier: see
   [Writing migrations: expand and contract](#writing-migrations-expand-and-contract) below.

### Writing migrations: expand and contract

During a rolling deploy `migrate` runs first and the **previous release keeps serving against the new schema**
until its tasks are replaced (and it is what a rollback goes back to). So every migration must keep the previous
release working: it may only **expand** the schema. A step that would break the previous release is a **contract**
step and ships in a **later release**, after a release whose code no longer uses the old shape (ED-64, M4-REL-03).

`node apps/api/scripts/migration-classifier.mjs` (a step of the CI `check` job; under a second) replays every
migration into a small schema model and classifies each statement of the migrations **after 0260** against what
existed before its migration (objects created in the same migration are new, so changing them there is always fine):

| Class        | Examples                                                                                                                                                                                                                                                                                                                       | CI      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| **expand**   | new table (also through `app.create_tenant_table`), partition, view, function, overload, trigger, permissive policy, index; nullable column; column with a constant or stable default (`now()`); `DROP NOT NULL`; `SET DEFAULT`; a check widened (dropped and re-added with every old IN-list value); dropping a check, a foreign key or a non-unique index; a foreign key or unique index through a new nullable column; `CREATE OR REPLACE FUNCTION` with the same argument types; `CREATE OR REPLACE VIEW`; `ENABLE` / `FORCE ROW LEVEL SECURITY`; grants; comments | passes  |
| **data**     | `INSERT`, `UPDATE`, `DELETE`, a function call (`select app.recount()`)                                                                                                                                                                                                                                                           | passes (an `UPDATE` / `DELETE` of an existing table warns: big backfills belong in a worker job per tenant, and FORCE RLS shows the owner 0 rows without a tenant context) |
| **contract** | `DROP` of a column, table, view, function, trigger, policy, unique index or unique constraint; any `RENAME`; `NOT NULL` column without a default, `SET NOT NULL`; a type change; `DROP DEFAULT`; a narrower check (an IN-list value removed) or another check expression; a new check, foreign key or unique index on existing columns; `REVOKE`; a restrictive policy; `TRUNCATE`; `DETACH PARTITION`; disabling a trigger for good | fails unless marked |
| **unknown**  | `DO` blocks, `ALTER POLICY`, a policy dropped and re-created, `DISABLE ROW LEVEL SECURITY`, transaction control, anything not recognised                                                                                                                                                                                        | fails unless marked |

It also fails `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` in a transactional file (the runner wraps every
file in a transaction unless its first line is `-- migrate:no-transaction`), and a **table rewrite** of an existing
table (a column with a volatile default such as `gen_random_uuid()`, a stored generated column), which holds an
exclusive lock while every row is rewritten. It warns (does not fail) about an index built without `CONCURRENTLY` on
an existing table and a constraint that validates every existing row under the table's lock: at the beta's sizes both
take well under a second; for a big table use `CREATE INDEX CONCURRENTLY` in its own `-- migrate:no-transaction` file,
and `ADD CONSTRAINT ... NOT VALID` followed by `VALIDATE CONSTRAINT`. It cannot see a column whose **meaning** changes
(same type, new values or units): treat that as a rename (new column, dual write, later contract).

**Splitting a breaking change.** Renaming `asset.notes` to `asset.description`:

```sql
-- 0.4.x, migration 0275 (expand): the new column, filled by a worker job per tenant, not here
alter table app.asset add column description text;
```

The 0.4.x code writes both columns and reads `description` (falling back to `notes` until the backfill job has
run). The release after it (0.5.0) neither reads nor writes `notes`. Then, in a release after 0.5.0 is tagged:

```sql
-- contract: asset.notes, replaced by asset.description (expanded in 0.4.1 / migration 0275; code stopped using it in 0.5.0)
alter table app.asset drop column notes;
```

The marker is the comment directly above the statement. The classifier accepts it only when migration 0275 exists
and is earlier, the tag `v0.5.0` exists and already contained migration 0275, the migration itself is not in
`v0.5.0` (so the contract ships at least one release after the code stopped using the old shape), and `expanded in`
names a tagged release no later than that one which contained 0275. Other common splits:

- **NOT NULL on an existing column:** release 1 writes the value everywhere and backfills; release 2 adds
  `check (x is not null) not valid`, then `validate constraint` (or `set not null`), marked as a contract.
- **Narrowing a check / removing an allowed value:** release 1 stops writing the value and migrates the rows;
  release 2 drops and re-adds the check without it, marked.
- **A new unique rule on existing data:** release 1 deduplicates and refuses duplicates in the code; release 2
  creates the unique index (`CONCURRENTLY` for a big table), marked.
- **Dropping a table, function or privilege the code uses:** stop using it in one release; drop it, marked, in the
  next.

**`-- compatible: <why>`** marks a statement the classifier cannot prove safe but a reviewer can: a `DO` block that
only grants a new role, an `integer` to `bigint` widening on a small table, a policy replaced by an equivalent one.
The reason is printed in CI and read in review; give a real sentence.

Run it yourself before pushing a migration: `node apps/api/scripts/migration-classifier.mjs` (`--verbose` prints
every statement, `--all` the report on every migration since 0001). The **Upgrade** workflow (run by hand)
(`scripts/ci/upgrade-test.sh`, [ci.md](ci.md)) proves it end to end: the previous release's api, worker and scheduler
against this checkout's schema, with a sign-in and a check-out. Run it locally with your own compose project and
ports: `COMPOSE_PROJECT=atrel ENV_FILE=ports.env scripts/ci/upgrade-test.sh`.

### Add or change a text in the phone app

Every text of `apps/mobile` is in `apps/mobile/src/i18n/messages/<area>.ts` (since 0.8.0) and read with
`useI18n().t('area.key')` in components or `t()` from `@/i18n` elsewhere; `pnpm --filter @assettracker/mobile lint`
fails on words written in the code or an unknown key. File layout, plurals, dates, the check and adding a language:
[translations-mobile.md](translations-mobile.md).

### Add or change a text on the public website

The website (`apps/site`, since 0.8.1) is in English at `/` and in Hindi, Spanish, French and German at `/hi/`,
`/es/`, `/fr/` and `/de/`. Its English texts are `apps/site/src/i18n/messages/en.ts` (with `{product}` for the product
name, never the name itself); each translation is `apps/site/src/i18n/locales/<code>.json`. A page is a view in
`apps/site/src/views/` used by two thin routes, `app/(en)/<page>/page.tsx` and `app/[lang]/<page>/page.tsx`; a new
page needs both and its path in `STATIC_PATHS` (`src/lib/seo.ts`). Change an English text, then the same key in each
JSON (or remove it there so the check asks for a translation); `pnpm --filter @assettracker/site lint` runs the
translation check (`--set site`). `pnpm --filter @assettracker/site dev` serves every language on port 3005. Details:
[translations.md](translations.md).

### Write or preview a documentation page

The documentation site (`apps/docs`, ADR 0013, served at `docs.<domain>`) shows the Markdown of `docs/guides` (User
guides), `docs/developers` (Developers), `docs/guides/changelog.md` (Changelog) and the API reference of
`docs/engineering/openapi.yaml`, read at build time. Write the page in the repository as usual: links between documents
stay repository links (`19-api-keys.md#revoke-a-key`, `../developers/errors.md`) and become site links; a link to an
engineering document is shown as plain text there. A new guide or developer page also needs its place in the sidebar
(`apps/docs/src/lib/nav.ts`) and, for a guide, its entry in `GUIDES` (`packages/schemas/src/guides.ts`): the unit tests
fail otherwise, and on any link to a missing page or `#anchor`. Repository-only notes go between
`<!-- docs-site:hide:start -->` and `<!-- docs-site:hide:end -->`.

```sh
pnpm --filter @assettracker/docs dev     # http://localhost:3006, reloads on change (search needs a build)
pnpm --filter @assettracker/docs build   # apps/docs/out, with the Pagefind search index
pnpm --filter @assettracker/docs serve   # that build on http://localhost:3006
pnpm --filter @assettracker/docs test    # every page renders; the link checker
DOCS_E2E_PORT=64306 pnpm --filter @assettracker/docs test:e2e   # Playwright + axe (DOCS_SCREENSHOTS=<dir> saves shots)
```

The menus and labels of the docs are translated like the website's (`apps/docs/src/i18n`, `i18n-check.mjs --set docs`).
Deploying it (Coolify, a static site behind the edge, its headers): ADR 0013, "Build, serve and deploy".

### Write a layout that mirrors right to left (Arabic)

Since 0.8.2 the web app, the website and the phone app mirror for a right-to-left language. Use logical sides only:
`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`/`text-end`, `border-s`, `rounded-e`... in Tailwind,
`margin-inline-start` / `inset-inline-end` / `text-align: start` in CSS, `marginStart` / `paddingEnd` / `start` in
React Native styles. `pnpm --filter @assettracker/web lint` (and the site's) runs `node scripts/ci/rtl-check.mjs`,
which names the logical twin of a physical class (`--fix` rewrites them); the phone's lint runs
`apps/mobile/scripts/check-rtl.mjs`. A deliberate physical direction gets `rtl-ignore: <reason>`. A new icon that
points along the reading direction goes into the mirrored list (`globals.css` on the web, `DIRECTIONAL_ICONS` on the
phone). To look at a screen right to left: `PW_SHOTS_DIR=<folder> E2E_PORT=52xxx pnpm --filter @assettracker/web
test:e2e:run e2e/rtl.spec.ts` (the mock offers Arabic with the English texts as a stand-in). What must not mirror
(numbers, tags, e-mails, charts' time axis) and why: [translations.md](translations.md), "Right to left".

### Add a route

1. Put it in the module that owns the data (`apps/api/src/<module>/`); other modules reach it through its
   `index.ts` facade only. ESLint enforces the boundaries (ADR 0003), and only `src/tenancy` and `src/db`
   may import the database client (ADR 0001).
2. Declare exactly one access rule on the handler: `@Public()`, `@Authenticated()`, `@SelfService()` or
   `@RequirePermission('resource:action')` (the permission must exist in the OpenAPI `x-permission` set).
   A route with no rule is denied and the `route-rules` unit test fails the build.
3. Do the work inside `TenancyService.withTenantTx({ tenantId }, fn)` (the auth guard sets the principal
   from the credential, never from a header, query or body), validate input with a zod schema through
   `ZodValidationPipe`, return problem+json errors through the platform helpers, use `listPage` for
   cursor pagination, ETag/`If-Match` for updates and `Idempotency-Key` for creates (ADR 0003).
4. Write audit rows and outbox events in the same transaction as the change (ADR 0004). Enqueue jobs
   with ids-only payloads, inside the transaction.
5. Update `docs/engineering/openapi.yaml` (and the generated client when it exists), add unit tests next to
   the code and e2e cases under `apps/api/test`, including a cross-tenant attempt.
6. Logs: use the injected pino logger; never log credentials. `tenant_id` goes into log fields and trace
   attributes, **never** into a metric label.

### Calling a URL a customer typed (ED-71)

Never `fetch` an address that came from a request or a stored setting. Use `outboundRequest` from
`apps/api/src/outbound` with an `OutboundPolicy` built from `OUTBOUND_PRIVATE_ALLOWLIST` (`ConnectionsService.policy`
holds one): it refuses non-http(s) schemes and credentials in the URL, checks every resolved address in the socket's
own DNS lookup (loopback, private, link-local and metadata ranges refused), does not follow redirects and caps time
and size. Its errors carry a `kind` to turn into a sentence. Store the credential of such a call in
`integration_connection` (envelope-encrypted, context `integration-credential:<tenant>:<id>`), never in a job payload,
a log or an audit row. Tests run a fake server on `127.0.0.1` and allow-list exactly its `host:port`
(`test/support/fake-snipeit.ts`).

## 8. Troubleshooting

**Git Bash rewrites my Docker paths.** MSYS converts anything that looks like a Unix path in arguments
(`-v /var/run/docker.sock:...`, `docker exec ... /docker-entrypoint-initdb.d/x.sql`, `-w /repo`) into
`C:/Program Files/Git/...`. Prefix the command with `MSYS_NO_PATHCONV=1` (or `export` it for the session);
the scripts under `scripts/ci/` already do. The same switch also stops `/dev/null` being translated for
native Windows programs: do not pass `-o /dev/null` to `curl.exe` under it, redirect the output instead
(`> /dev/null`). Bind-mount sources must be Windows-style (`E:/path/...`) or relative.

**`pnpm: command not found`, or `pnpm -v` is not 12.21.0.** Corepack is not enabled (`corepack enable`; on
Windows from an elevated terminal, or with `--install-directory`), or an older global pnpm shadows the
Corepack shim (`where pnpm` / `which -a pnpm`; uninstall the global one: `npm rm -g pnpm`). If Corepack
reports `Cannot find matching keyid`, update it: `npm i -g corepack@latest`. Inside a directory with a
different `packageManager` Corepack will insist on that version, which is the intent.

**pnpm 12 refuses to install a package.** Two rules apply here (`pnpm-workspace.yaml`):
`minimumReleaseAge: 20160` rejects versions published in the last 14 days (`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`;
a deliberately fresh pin needs the founder's OK and an entry for exactly that version in `minimumReleaseAgeExclude`,
with a reason and a removal date), and lifecycle scripts only run for packages listed in
`allowBuilds`. `ERR_PNPM_OUTDATED_LOCKFILE` means `pnpm-lock.yaml` was not updated with the change:
run `pnpm install` and commit it. Always pin exact versions (no `^`).

**Port already allocated / address already in use.** Something owns 5433, 6432, 3000 or 8025. Find it
(`netstat -ano | findstr :5433` on Windows, `lsof -i :5433` elsewhere) or change the host port in `.env`.
On Windows, Hyper-V and WSL can reserve ranges: `netsh interface ipv4 show excludedportrange protocol=tcp`.

**e2e: everything passes but nothing ran.** A variable is missing and the suites skipped (section 5). Use
`assert-no-skips.mjs`. **e2e: `password authentication failed`** on the pooled run: PgBouncer reads
`docker/pgbouncer/userlist.txt`; after changing a role password in the database update the file too.
**e2e: `role "app_owner" does not exist`**: the data directory was initialised before `01-roles.sql` existed
or the volume is from another project; `docker compose down -v` and start again.

**`/readyz` stays 503.** The body says why: `db` (Postgres or PgBouncer not reachable, wrong
`DATABASE_URL`) or `migrations` with the list of pending ones (the `migrate` service failed or did not run:
`docker compose logs migrate`). The api starts before migrations finish on purpose; readiness is the gate.

**Prisma client missing (`Cannot find module .../generated/prisma`).** It is generated and gitignored:
`pnpm --filter @assettracker/api db:generate` (the `build`, `test` and `typecheck` scripts do it for you).

**MinIO image.** `minio/minio` is no longer published on Docker Hub; compose uses `chainguard/minio` and
`MINIO_IMAGE` overrides it.

**Docker out of space or slow builds.** `docker builder prune`; the Dockerfile uses a BuildKit cache mount
for the pnpm store, so keep BuildKit on (the default).
