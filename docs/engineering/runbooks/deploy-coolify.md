# Deploy the Cloud on Coolify

ED-97; plan decisions 32 and 35; AUDIT B.126. The set-up of the Cloud beta: **one server in India running Coolify**,
a **managed PostgreSQL** next to it, the files in **Cloudflare R2**, e-mail through an SMTP provider. Everything the
server runs is in [`deploy/coolify/docker-compose.yml`](../../../deploy/coolify/docker-compose.yml); every setting is
listed with a one-line explanation in [`deploy/coolify/.env.example`](../../../deploy/coolify/.env.example).

**What Coolify is, in plain words.** Coolify is a free, open-source control panel you install on your own server. It
does what Heroku or Vercel do for you: it takes our code from GitHub, builds the Docker images, starts the containers,
gets the HTTPS certificates (Let's Encrypt) and sends each address to the right container through its proxy
(Traefik). We keep full control of the server; there is no per-seat or per-app fee.

## 1. What runs where

```text
            browsers, phones, payment providers
                         |  HTTPS (Let's Encrypt)
        +----------------v----------------------------------- the server (4 vCPU / 8 GB, India) --+
        |  Coolify's proxy (Traefik)                                                              |
        |    app.<domain>/v1, /healthz, /readyz --> api (port 3000)                               |
        |    app.<domain>  (everything else)    --> web  (static app + headers + CSP)             |
        |    <domain>                           --> site (public website)                         |
        |    docs.<domain>                      --> docs (documentation site)                     |
        |  worker, scheduler, clamav (virus scan), pgbouncer (connection pool), migrate (one-shot)|
        +---------|---------------------------------|---------------------------|-----------------+
                  | private network, TLS            | HTTPS                     | SMTPS
          managed PostgreSQL 18              Cloudflare R2 (files)       e-mail provider
          (backups, restore to a minute)     + its own backup bucket
```

No container publishes a port: only the proxy listens on 80 and 443. The ops port (9464: `/metrics`, `/status`) and
the database never face the internet.

**Choices made in this file (ED-97):**

- **The web edge is our own image** (`apps/web/Dockerfile` target `runtime`, ED-92 founder decision 2, recommended in
  FOUNDER-TODO): one tested place for the security headers and each page's Content Security Policy. Caddy is not used.
  `/v1` goes from the proxy straight to the api (one hop less per request); the image's own `/v1` proxy is the fallback.
- **Our own PgBouncer**, even when the provider offers a pooler: the app needs transaction pooling with
  `max_prepared_statements = 100` and no reset query (what the isolation suite proved, ADR 0001); managed poolers
  differ on both. It is small (128 MB) and writes its settings from the environment at each start.
- **Images are built by Coolify from the Git commit.** The web app, the website and the docs read their addresses at
  build time, so they are built for our domain anyway. The first build takes 10-20 minutes; later builds reuse the
  layers.

## 2. Before you start: accounts and names

You need (FOUNDER-TODO, "Cloud set-up"): the **final domain** (decision 32, printed on every label), a **server
provider** with a data centre in India (DigitalOcean Bangalore, or Hostinger, Linode, Vultr, AWS Lightsail Mumbai), a
**managed PostgreSQL** at the same provider and region, a **Cloudflare account** (DNS and R2), an **SMTP provider**
(Amazon SES, Postmark, Brevo, ...), and a **password manager** for the secrets below.

Generate the secrets on your laptop (Git Bash or any Linux/macOS terminal), store each in the password manager, and
paste them into Coolify later:

```bash
for r in APP_OWNER APP_USER APP_OPERATOR APP_IDENTITY APP_RETENTION; do echo "${r}_PASSWORD=$(openssl rand -hex 24)"; done
openssl rand -base64 32   # the MASTER KEY: without it the encrypted data cannot be read. Keep two copies
```

The master key is the one secret that never goes into Coolify: it is a **file on the server** (plan decision 35),
written once after the server exists (section 3) and mounted read-only into the containers:

```bash
sudo install -d -m 0700 /data/assettracker
sudo sh -c 'umask 077; cat > /data/assettracker/master_key'   # paste the key, Enter, then Ctrl+D
sudo chown 1000:1000 /data/assettracker/master_key && sudo chmod 0400 /data/assettracker/master_key
```

(uid 1000 is the `node` user the containers run as.) `MASTER_KEY_FILE_PATH` names this file; include
`/data/assettracker` in the server's backups or snapshots, and keep the password-manager copy.

## 3. Create the server

1. At the provider: a VPS in India, **4 vCPU / 8 GB / 160 GB SSD** (capacity.md: the pilot size; 8 vCPU / 16 GB for
   the launch), **Ubuntu 24.04 LTS**, your SSH key (no password login), and the provider's **private network / VPC**
   switched on (the database will sit on it).
2. Turn on the provider's weekly server backups or snapshots (they cover Coolify's own settings).
3. Firewall (the provider's cloud firewall): allow **22** from your own address only, **80** and **443** from anywhere,
   and **8000** from your own address only while you install Coolify (closed again in step 4.4).
4. Log in once and update: `sudo apt update && sudo apt -y upgrade && sudo apt -y install unattended-upgrades`, then
   reboot.

## 4. Install Coolify

1. On the server: `curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash` (the official installer; it
   installs Docker and Coolify). Read the script first if you like: it is the same URL in a browser.
2. Open `http://<server ip>:8000` at once and create the admin account (the first visitor becomes admin). Turn on
   two-factor authentication (Profile).
3. Settings > Instance's domain: `https://coolify.<domain>` (a DNS record for it, section 7), so the panel itself has
   HTTPS.
4. Close port 8000 in the firewall; use `https://coolify.<domain>` from now on.
5. Servers > localhost: check that the proxy (Traefik) is running. Coolify's default resolver for certificates is
   called `letsencrypt` (our labels use that name: `TRAEFIK_CERT_RESOLVER`).

## 5. The managed PostgreSQL and the roles

1. Create a **PostgreSQL 18** cluster (16 works too) in the **same region and private network** as the server. Size:
   at least **2 vCPU / 4 GB** (about 100 connections). Allow connections from the server only ("trusted sources").
2. Create a database named `app` (the provider's panel), owned by the admin user it gives you (e.g. `doadmin`).
3. Create the five roles with our script, from the server (it has Docker), as the provider's admin user. Use the
   **private** host name and the port the panel shows:

   ```bash
   git clone --depth 1 https://github.com/<owner>/<repo>.git at && cd at
   docker run --rm -it -v "$PWD/docker/postgres/init:/init:ro" postgres:18 \
     psql "postgres://<admin user>@<private host>:<port>/app?sslmode=require" -v ON_ERROR_STOP=1 \
       -v app_owner_password=<APP_OWNER_PASSWORD> -v app_user_password=<APP_USER_PASSWORD> \
       -v app_operator_password=<APP_OPERATOR_PASSWORD> -v app_identity_password=<APP_IDENTITY_PASSWORD> \
       -v app_retention_password=<APP_RETENTION_PASSWORD> -f /init/01-roles.sql
   ```

   It asks for the admin password. It is safe to run again (it only sets what is missing and resets the passwords).
   **If a line fails with "permission denied" or "must be owner"**: managed services do not give a full superuser.
   Run `grant app_owner to <admin user>;` in the same `psql` and run the script again; if it still fails, send me the
   message. Nothing in the app needs more than what the script grants.
4. **TLS to the database.** Connections are encrypted (`PGBOUNCER_SERVER_TLS_SSLMODE=require`,
   `POSTGRES_SSLMODE=no-verify`). Checking the server's certificate as well (`verify-full`) needs the provider's CA
   file in the containers; on the provider's private network encryption alone is the beta setting (ED-97).

**If PostgreSQL runs on the server instead** (plan decision 35 as amended 2026-12-10): create it as its own Coolify
resource from [`docker/backup/compose.backup.yml`](../../../docker/backup/compose.backup.yml) (the image with
pgBackRest, its settings and `init: true`; not the `backup-*` stand-ins), put it on the same Docker network ("Connect
to predefined network"), run step 3 against it, and set `POSTGRES_HOST` to its container name,
`POSTGRES_SSLMODE=disable`, `PGBOUNCER_SERVER_TLS_SSLMODE=disable`. Backups are then ours:
[backup-and-restore.md](backup-and-restore.md) section 2, all of it. Leave 3 GB of the server's memory for it
(capacity.md) and lower `API_MEMORY`/`WORKER_*` if needed.

## 6. The files bucket (Cloudflare R2)

1. R2 > Create bucket `assettracker-files` (location hint: Asia-Pacific). **Not public.**
2. R2 > Manage API tokens > Create: **Object Read & Write**, this bucket only. Copy the Access Key ID and Secret into
   `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`; `S3_ENDPOINT` and `WEB_FILES_ORIGIN` are
   `https://<account id>.r2.cloudflarestorage.com` (shown on the bucket's page).
3. The bucket's **CORS policy** (Settings > CORS), so browsers can upload with the signed links:

   ```json
   [
     {
       "AllowedOrigins": ["https://app.<domain>"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["content-type", "if-none-match"],
       "ExposeHeaders": ["etag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   Without `if-none-match` every browser upload fails (AUDIT B.109).
4. Object versioning or a lifecycle copy for the files (backup-and-restore.md section 1: the files are not in the
   database backups).
5. **`files.<domain>`** (decision 32) is not used yet: R2's signed upload and download links work only on the
   `r2.cloudflarestorage.com` address, not on a custom domain, so `S3_PUBLIC_ENDPOINT` stays empty (the same address as
   `S3_ENDPOINT`). It is still cookie-less and apart from the app, which is what `files.` was for. A CDN in front of
   the files can take that name later without changing the app.
6. A second bucket for the database backups only when PostgreSQL runs on the server (section 5).

## 7. DNS

At Cloudflare (or the registrar), A records to the server's public IP, **DNS only (grey cloud)**:

| Name | Points to | Why |
| --- | --- | --- |
| `app` | server IP | the app, the API, the QR addresses |
| `@` (the domain itself) | server IP | the website |
| `docs` | server IP | the documentation site |
| `coolify` | server IP | Coolify's panel |

Grey cloud because Let's Encrypt's check and the real visitor addresses (per-address limits, audit rows) both need
the proxy to see the visitor directly. Turning Cloudflare's proxy on later is possible: then Traefik must trust
Cloudflare's addresses and `TRUST_PROXY` becomes 2 (tell me first). Also add the mail provider's SPF, DKIM and DMARC
records, and a `www` redirect to the domain if you want one (a Cloudflare redirect rule).

## 8. Create the application in Coolify

1. Projects > New > `assettracker` > Production > **+ New resource** > **Private repository (with GitHub App)**: install
   Coolify's GitHub App on our repository only.
2. Branch `main`; **Build pack: Docker Compose**; Base directory `/`; Docker Compose location
   `/deploy/coolify/docker-compose.yml`.
3. **Domains**: leave every service's domain field **empty**. The routing is in the file's labels (`traefik.*`), built
   from `APP_DOMAIN`, `SITE_DOMAIN` and `DOCS_DOMAIN`; a domain typed here would add a second router.
4. **Environment Variables** > Developer view: paste `deploy/coolify/.env.example`, then fill in the real values (the
   secrets from section 2, the database host, R2, SMTP). Mark the passwords, `S3_SECRET_ACCESS_KEY`,
   `SMTP_URL` and `EXPO_ACCESS_TOKEN` as **Locked** (hidden in the panel). Turn on "Include Source Commit in Build"
   (it sets `SOURCE_COMMIT`, the version the api reports).
5. Do not turn on "Connect to predefined network" (only needed for section 5's database on the server).

The master key is not a variable: the containers read the server's file (section 2) as `/run/secrets/master_key`.
(Compose can also make a secret from a variable, but it copies it into the container, which a read-only container
refuses: found in the local test.)

## 9. The first deploy

1. **Deploy.** Coolify builds the four images (api once for migrate, api, worker and scheduler; web; site; docs), then
   starts them in order: pgbouncer and clamav, **migrate** (creates every table as `app_owner`, then exits 0), then api,
   worker and scheduler, then web. ClamAV downloads its virus signatures first (2-3 minutes).
2. Watch the deployment log; then each container's log in the resource's page. `migrate` shows as "exited": that is
   right (it runs once per deploy).
3. The checks of section 13.
4. Create our own operator account (the console), from the server:

   ```bash
   SCHED=$(docker ps --format '{{.Names}}' | grep scheduler)
   docker exec "$SCHED" node dist/cli/main.js operator:create --email you@<domain> --name "Your Name"
   ```

   It prints a one-time password and the two-step set-up; sign in at `https://app.<domain>/operator`.
5. Payment providers are added in the operator console (never in the environment). Public sign-up stays off
   (`SIGNUP_ENABLED=false`) until launch day.

## 10. Migrations and later deploys

- **Every deploy runs `migrate` first**, before the new api, worker and scheduler start; if it fails, they are not
  replaced and the old ones keep running. Migrations are **expand-only** (a column or table is added, never removed in
  the same release), so the running release keeps working on the new schema while the new one starts.
- **Deploy**: merge to `main`, then press Deploy in Coolify (or turn on automatic deploys on push once CI is green on
  `main`). Pick a quiet hour (early morning IST).
- **Downtime of a deploy.** Coolify deploys a compose file with `docker compose up`: each changed container is replaced,
  not rolled. The static sites come back within seconds; **the api is away for about 10-30 seconds** while the new one
  passes its readiness check (measured locally: about 12 seconds of `404`/`502` on `/v1/health` in a 19-second
  redeploy of migrate, api, worker, scheduler and web). Browsers see a short "can't reach the server" and retry; the phone app keeps its queue
  and sends it again; payment providers retry their webhooks. True zero downtime needs two api containers behind the
  proxy (capacity.md: only on 8 vCPU) or the api as its own Coolify application with rolling updates: planned with the
  launch server, not the beta.
- **A deploy that changes only environment variables** still needs Redeploy (containers read them at start). A change
  to `APP_DOMAIN`, `SITE_DOMAIN`, `DOCS_DOMAIN`, `PRODUCT_NAME`, `SUPPORT_EMAIL` or `WEB_SENTRY_DSN` also rebuilds the
  static sites (they are baked in at build time).

## 11. Rollback

1. **The app is wrong, the data is fine** (the usual case): Coolify > the resource > Deployments > the last good one >
   **Redeploy** (it builds that commit again), or `git revert` the bad merge and deploy. The old code runs on the new
   schema (expand-only migrations).
2. **Sign-up or payments misbehave after launch**: turn public sign-up off in the environment (`SIGNUP_ENABLED=false`,
   Redeploy) or disable the provider in the operator console; existing customers keep working.
3. **Data damaged** (a bad migration, a mass delete): restore the database to the minute before (section 12), point
   `POSTGRES_HOST` at the restored database, Redeploy.

## 12. Backups

- **Managed PostgreSQL**: the provider backs up and restores. Check in its panel that **point-in-time restore** is on
  and how far back it goes (DigitalOcean: 7 days; AWS RDS: up to 35 days; we want 35 days, decision 35); restoring
  creates a **new** database cluster at a chosen minute, so a restore is: restore, then section 11 step 3. RPO is the
  provider's (a few minutes), RTO under an hour. What the provider does **not** cover: the files (R2, section 6 step
  4), the master key (its file on the server and the password manager), and a copy outside the provider (a nightly logical dump to R2 is the second line;
  it needs a role that can read past row-level security, which managed services may not give: to check with the
  chosen provider, open question in ED-97).
- **PostgreSQL on the server** (section 5's alternative): everything in
  [backup-and-restore.md](backup-and-restore.md) applies: pgBackRest to R2, nightly full backup and logical dump, the
  timed drill.
- Either way: **run a restore drill before the first pilot customer** and every quarter (launch checklist O3), and
  write the times down in backup-and-restore.md section 7.

## 13. Checks after every deploy

From your laptop (Git Bash), in the repository:

```bash
APP_DOMAIN=app.<domain> SITE_DOMAIN=<domain> DOCS_DOMAIN=docs.<domain> deploy/coolify/smoke.sh
```

It checks, through the real proxy and certificates: `/v1/health` and `/readyz` answer 200 (database, sign-in
database, migrations), the API answers carry HSTS, `/metrics` is not public, the web app, the website and the docs
answer with their Content Security Policy, HSTS and the other headers, a label's QR address opens the app, HTTP goes
to HTTPS, the website may read the price list (CORS), and the docs' API contract names `https://app.<domain>`. It
ends with `smoke: all checks passed`.

Then, by hand, once per deploy: sign in to the app and open an asset with a photo (the files bucket and its CORS);
upload a small file and see it become "clean" (ClamAV); in the resource's page every container is green except
`migrate` (exited 0). On the server:

```bash
API=$(docker ps --format '{{.Names}}' | grep -E 'api-' | head -1)
docker exec "$API" node -e "fetch('http://127.0.0.1:9464/status').then(r=>r.text()).then(console.log)"
```

shows every dependency (database, sign-in database, jobs and the worker's last job, storage, mail) as `ok`.

## 14. Monitoring

[monitoring.md](../monitoring.md) section 5, with these addresses:

1. **Better Stack**: an HTTP monitor on `https://app.<domain>/readyz` (expect 200 and `ready`), one on
   `https://<domain>/` and `https://docs.<domain>/`, the status page, the on-call route to your phone.
2. **GlitchTip**: its own Coolify resource (Coolify's one-click service "GlitchTip") on `errors.<domain>`; one project
   each for api, web and mobile; `SENTRY_DSN` (api), `WEB_SENTRY_DSN` and `WEB_ERROR_ORIGIN` (web), then Redeploy.
3. **Grafana Cloud**: Grafana Alloy as one more Coolify resource on the same Docker network ("Connect to predefined
   network"), scraping `<api container>:9464`, `<worker container>:9464`, `<scheduler container>:9464` (job names
   `assettracker-api`, `-worker`, `-scheduler`) and the host's node exporter; import
   [alert-rules.yml](../monitoring/alert-rules.yml). The ops port is reachable only inside the server.
4. Coolify's own notifications (Settings > Notifications: e-mail or Telegram) for failed deploys and stopped
   containers.

## 15. When something goes wrong

The [runbooks](README.md) apply as written; find the containers with `docker ps --format '{{.Names}}'` (Coolify names
them `<service>-<resource id>`). The usual first steps: the resource's Logs tab, `ops /status` (section 13), the
deployment log. A container that keeps restarting: its log's last lines; the most common causes on a first deploy are a
wrong database password (pgbouncer: "SASL authentication failed"; fix the variable, Redeploy), the database not
reachable (trusted sources, private network) and a missing variable (the deploy stops with "required variable ...
is missing a value").

## Tested locally

`deploy/coolify/local-test.sh` runs this exact file on a development machine with stand-ins (PostgreSQL for the
managed database with the roles made by `01-roles.sql`, MinIO for R2, Mailpit for SMTP, Traefik with Coolify's entry
point names for Coolify's proxy), fake domains reached with `curl --resolve`, the container checks (non-root, read-only,
no capabilities, healthy) and `smoke.sh` including a full self-service sign-up. What only the real server can show:
Coolify's handling of the labels, the master key's file mount and the one-shot `migrate`; Let's Encrypt; the
managed database's permissions for `01-roles.sql`; R2's CORS and signed links (AUDIT B.126).
