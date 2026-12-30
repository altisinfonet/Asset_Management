# Deploy the Cloud on Coolify

ED-97 (amended 2026-12-18); plan decisions 32 and 35; AUDIT B.126 and B.128. The set-up of the Cloud beta: **one
server in India running Coolify**, with **PostgreSQL on the same server** (founder 2026-12-18: "on the server itself
for now; we will think later about a managed database"), its backups in a **Cloudflare R2** bucket of their own, the
files in another R2 bucket, e-mail through an SMTP provider. The server runs two Coolify resources from this
repository:

- **the database**: [`deploy/coolify/database.yml`](../../../deploy/coolify/database.yml) (PostgreSQL 18 with
  pgBackRest), settings in [`deploy/coolify/database.env.example`](../../../deploy/coolify/database.env.example);
- **the app**: [`deploy/coolify/docker-compose.yml`](../../../deploy/coolify/docker-compose.yml), settings in
  [`deploy/coolify/.env.example`](../../../deploy/coolify/.env.example).

A managed PostgreSQL stays possible later without changing the app: section 16. **On a small server shared with other
projects** (a test with invited people): section 17, which says which steps of the others it uses.

**Our addresses** (the domain is **axemtra.com**, decided 2026-12-18, ED-100): the app and the API
`https://app.axemtra.com` (also in every label's QR code), the website `https://axemtra.com`, the documentation
`https://docs.axemtra.com`, the status page `status.axemtra.com` (at launch);
`files.axemtra.com` reserved. Below, `<domain>` in a pattern means `axemtra.com`.

**What Coolify is, in plain words.** Coolify is a free, open-source control panel you install on your own server. It
does what Heroku or Vercel do for you: it takes our code from GitHub, builds the Docker images, starts the containers,
gets the HTTPS certificates (Let's Encrypt) and sends each address to the right container through its proxy
(Traefik). We keep full control of the server; there is no per-seat or per-app fee.

## 1. What runs where

```text
            browsers, phones, payment providers
                         |  HTTPS (Let's Encrypt)
        +----------------v---------------------------------- the server (8 vCPU / 16 GB, India) --+
        |  Coolify's proxy (Traefik)                                                              |
        |    app.<domain>/v1, /healthz, /readyz --> api (port 3000)                               |
        |    app.<domain>  (everything else)    --> web  (static app + headers + CSP)             |
        |    <domain>                           --> site (public website)                         |
        |    docs.<domain>                      --> docs (documentation site)                     |
        |  app resource: worker, scheduler, clamav, pgbouncer (connection pool), migrate (one-shot)|
        |       | the database resource's own Docker network (never leaves the server)           |
        |  database resource: postgres (PostgreSQL 18 + pgBackRest, its own volume)              |
        +-------|--------------------------------|---------------------------|------------------+
                | HTTPS: WAL every minute,       | HTTPS                     | SMTPS
                | nightly backup, logical dump   |                           |
        Cloudflare R2: db-backups bucket   Cloudflare R2: files bucket   e-mail provider
        (encrypted before upload)
```

No container publishes a port: only the proxy listens on 80 and 443. The ops port (9464: `/metrics`, `/status`) and
the database never face the internet; the database accepts only the five application roles, from its own Docker
network, and its superuser only through `docker exec`.

**Never turn on "Connect to predefined network"** (changed in 0.8.10, ED-104; the runbook asked for it before). That
network is shared by every project of the server, and Coolify adds each container to it under its short name (`api`, `postgres`,
...). With another project's `api` there, both answer in turn, for us and for them; and every container on it can use our
virus scanner and read `/metrics` without a password (tested, AUDIT B.145). Instead, the three containers that talk to PostgreSQL
join the database resource's own network (`DATABASE_NETWORK`).

**Choices made in this file (ED-97):**

- **The web edge is our own image** (`apps/web/Dockerfile` target `runtime`, ED-92 founder decision 2, recommended in
  FOUNDER-TODO): one tested place for the security headers and each page's Content Security Policy. Caddy is not used.
  `/v1` goes from the proxy straight to the api (one hop less per request); the image's own `/v1` proxy is the fallback.
- **The database is its own Coolify resource**, not a service of the app's file (ED-97, 2026-12-18): deploying or
  rolling back the app never restarts or rebuilds the database; its backups are its own scheduled tasks; and moving to
  a managed database later is one variable of the app (`POSTGRES_HOST`). Not Coolify's one-click PostgreSQL: its
  backups are nightly `pg_dump`s only (no WAL archiving, so up to a day lost instead of a minute) and its image has no
  pgBackRest. Ours is the image the restore drill tested (AUDIT B.117).
- **Our own PgBouncer** (also in front of a managed database later): the app needs transaction pooling with
  `max_prepared_statements = 100` and no reset query (what the isolation suite proved, ADR 0001); managed poolers
  differ on both. It is small (64 MB) and writes its settings from the environment at each start.
- **Images are built by Coolify from the Git commit.** The web app, the website and the docs read their addresses at
  build time, so they are built for our domain anyway. The first build takes 10-20 minutes; later builds reuse the
  layers.

## 2. Before you start: accounts and names

You need (FOUNDER-TODO, "Set up the Cloud server"): the **final domain** (decision 32, printed on every label), a
**server provider** with a data centre in India (DigitalOcean Bangalore, or Hostinger, Linode, Vultr, AWS Lightsail
Mumbai), a **Cloudflare account** (DNS and R2: one bucket, sections 5 and 6), an **SMTP provider** (Amazon SES,
Postmark, Brevo, ...), and a **password manager** for the secrets below. No managed database to buy.

Generate the secrets on your laptop (Git Bash or any Linux/macOS terminal), store each in the password manager, and
paste them into Coolify later:

```bash
for r in APP_OWNER APP_USER APP_OPERATOR APP_IDENTITY APP_RETENTION POSTGRES_SUPERUSER; do echo "${r}_PASSWORD=$(openssl rand -hex 24)"; done
openssl rand -base64 32   # the MASTER KEY: without it the encrypted data cannot be read. Keep two copies
openssl rand -base64 48   # BACKUP_CIPHER_PASS: without it no backup can be read. Keep two copies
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

### Server size

**Chosen (founder, 2026-12-18): 8 vCPU / 16 GB RAM / 320 GB SSD** (DigitalOcean Bangalore: about $96 a month); set the 16 GB values of both `.env.example` files. Because the database
now shares the server. The memory each container may use (its limit; the defaults of the two `.env.example` files fit
the smaller server, the larger values are listed there):

| On the server | 4 vCPU / 8 GB | 8 vCPU / 16 GB |
| --- | ---: | ---: |
| PostgreSQL (of which `shared_buffers`) | 1.75 GB (512 MB) | 5 GB (1.5 GB) |
| ClamAV (virus signatures in memory) | 1.5 GB | 2 GB |
| api | 1 GB | 2 GB |
| worker | 512 MB | 1 GB |
| scheduler | 512 MB | 768 MB |
| PgBouncer, web, site, docs | 384 MB | 384 MB |
| **Our containers together** | **5.6 GB** | **11.1 GB** |
| Coolify itself (panel, its database, Redis, Traefik) | about 0.75 GB | about 0.75 GB |
| GlitchTip (error tracking, section 14) | about 1 GB | about 1 GB |
| Grafana Alloy, the operating system | about 0.65 GB | about 0.65 GB |
| **Total** | **about 8 GB of 8** | **about 13.5 GB of 16** |
| Left for building images (Coolify builds on the server: 2-3 GB for 10-20 minutes per deploy) | none | about 2.5 GB |

Measured locally at rest with the database on the server (AUDIT B.128): PostgreSQL about 115 MB before it caches
data, ClamAV about 1 GB, api about 280 MB, scheduler about 300 MB, worker about 210 MB, each static site about 18 MB,
PgBouncer 8 MB. Under the load test (capacity.md) PostgreSQL filled its whole limit with cache, the api used 370-480 MB
and the worker 260-340 MB.

ClamAV's daily update (0.8.10): the updater no longer loads the new signatures a second time to try them. That took 1.6 GB for
some seconds, over the 1.5 GB limit, and on a server without swap it ended the scanner for good (AUDIT B.145).

On 8 GB the limits add up to the whole machine and a deploy's build has no room: it works only with GlitchTip
elsewhere (glitchtip.com) and a 4 GB swap file, and gives PostgreSQL a cache of about 1 GB (fine up to about 500,000
assets). 8 vCPU / 16 GB also gives the CPU headroom capacity.md asks for (about 100 requests a second, the backups'
compression at night, builds during the day) and costs less than the previous plan of a 4 vCPU / 8 GB server ($48)
plus a managed database ($60).

**Disk:** 320 GB with the 16 GB plan (160 GB with the 8 GB plan) is plenty for the beta: about 2.5 GB of database per
million assets with a year of history, up to 2 GB of WAL (`max_wal_size`), the logical dump's temporary file (the
compressed database), and Docker's images and build cache (the largest part; Coolify's "Docker cleanup" in the
server's settings keeps it in check). Files and photos are in R2, not on the disk.

### Create it

1. At the provider: a VPS in India of the size above, **Ubuntu 24.04 LTS**, your SSH key (no password login). No
   private network is needed: nothing leaves the server except HTTPS to R2 and the mail provider.
2. Turn on the provider's weekly server backups or snapshots (they cover Coolify's own settings and are one more copy
   of the database volume; the real database backups are section 5's).
3. Firewall (the provider's cloud firewall): allow **22** from your own address only, **80** and **443** from anywhere,
   and **8000** from your own address only while you install Coolify (closed again in step 4.4).
4. Log in once and update: `sudo apt update && sudo apt -y upgrade && sudo apt -y install unattended-upgrades`, then
   reboot.
5. Only on the 4 vCPU / 8 GB plan, a 4 GB swap file (a safety net for builds, not for normal running):

   ```bash
   sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl --system
   ```

## 4. Install Coolify

1. On the server: `curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash` (the official installer; it
   installs Docker and Coolify). Read the script first if you like: it is the same URL in a browser.
2. Open `http://<server ip>:8000` at once and create the admin account (the first visitor becomes admin). Turn on
   two-factor authentication (Profile).
3. Settings > Instance's domain: `https://coolify.axemtra.com` (a DNS record for it, section 7), so the panel itself has
   HTTPS.
4. Close port 8000 in the firewall; use `https://coolify.axemtra.com` from now on.
5. Servers > localhost: check that the proxy (Traefik) is running. Coolify's default resolver for certificates is
   called `letsencrypt` (our labels use that name: `TRAEFIK_CERT_RESOLVER`).

## 5. The database on the server

PostgreSQL 18 with pgBackRest, as its own Coolify resource. What it does by itself: creates the database `app` and the
five application roles on its first start (`at-roles`, the same `01-roles.sql` as development and CI), archives every
WAL file to the backup bucket (at least once a minute: at most about a minute of work is lost if the server dies), and
accepts only those five roles over the network. What you add: the bucket (if section 6 has not made it yet), the resource, three scheduled tasks.

1. **The bucket** (Cloudflare R2, backup-and-restore.md section 2): one bucket for everything (founder 2026-12-21):
   R2 > Create bucket `axemtra` (location hint: Asia-Pacific; **not public**). The backups go to its folder
   `db-backups/`, the files to `tenants/`; both folders appear by themselves. A token for the backups: Manage API
   tokens > Create > **Object Read & Write**, this bucket only (pgBackRest deletes expired backups itself). A lifecycle
   rule: delete objects with the prefix `db-backups/logical/` after 35 days. **Always give the prefix**: a rule without
   one deletes the customers' files too. No bucket lock (untested with pgBackRest, which rewrites some of its files).
   Because a token reaches the whole bucket, **turn on the server provider's automatic backups** as well: they are the
   copy of the database that a stolen R2 key cannot delete.
2. **The resource:** Projects > `assettracker` > Production > **+ New resource** > the same GitHub App and repository >
   Branch `main`, **Build pack: Docker Compose**, Base directory `/`, Docker Compose location
   `/deploy/coolify/database.yml`. Leave the domain field **empty** (no web traffic).
3. **Environment Variables** > Developer view: paste
   [`deploy/coolify/database.env.example`](../../../deploy/coolify/database.env.example) and fill it in: the
   superuser password and the five role passwords (section 2), the bucket's endpoint
   (`<account id>.r2.cloudflarestorage.com`, without `https://`), key and secret, `BACKUP_CIPHER_PASS`, and the size
   values of your server (the file lists both sizes). Mark every password, `BACKUP_S3_KEY_SECRET` and
   `BACKUP_CIPHER_PASS` as **Locked**. The five role passwords are needed by both resources: put them once in the
   environment's **Shared Variables** (Production > Shared variables) and write `{{environment.APP_OWNER_PASSWORD}}`
   and so on in both.
4. **Connect to predefined network: off** (section 1). The app joins this resource's own network instead.
5. **Deploy.** The first build takes 2-3 minutes (PostgreSQL's image plus pgBackRest). The log ends with
   `at-roles: the application roles are in place` and `database system is ready to accept connections`; the container
   turns healthy.
6. **Its network for the app:** this resource's id (the last part of its page's address, after `/application/`; also in the
   container's name). This is the app's `DATABASE_NETWORK` (section 8); `POSTGRES_HOST` is `postgres`. (Not the
   container's name: Coolify adds the time of the deploy to it, so it changes every time.)
7. **Start the backups**, on the server (`DB` is the database container from now on):

   ```bash
   DB=$(docker ps --format '{{.Names}}' | grep '^postgres-')
   docker exec "$DB" at-stanza-init     # the repository in the bucket; then `check` archives one WAL file
   docker exec "$DB" at-backup          # the first full backup and the logical dump
   docker exec "$DB" pgbackrest info    # one full backup listed, "status: ok"
   ```

8. **Scheduled tasks** (the database resource > Scheduled Tasks > + Add; Container: `postgres`). Coolify runs them in
   the instance's time zone (Settings: set Asia/Kolkata, or convert to UTC: 02:30 IST is 21:00 UTC):

   | Name | Command | Frequency | What it does |
   | --- | --- | --- | --- |
   | nightly-backup | `at-backup` | `30 2 * * *` | full backup, expiry past 35 days, the encrypted logical dump, metrics, the heartbeat ping |
   | midday-backup | `env LOGICAL_DUMP=off at-backup diff` | `30 14 * * *` | a differential backup: a restore replays at most half a day of WAL |
   | backup-metrics | `at-backup-metrics` | `*/5 * * * *` | backup age and WAL archiving for Grafana's alerts (section 14) |

9. **Checks:** `docker exec "$DB" psql -d app -Atc "select rolname from pg_roles where rolname like 'app%' order by 1"`
   lists the five roles; `docker port "$DB"` prints nothing (no published port).

**Never Delete the database resource to "start again".** Coolify's Delete removes its volumes (the box is ticked by
default): the data is gone, the new resource gets a new id (`DATABASE_NETWORK` of the app changes) and the backups stop
with `[051] system-id ... do not match` until the stanza is replaced ([backup-failed.md](backup-failed.md), section
1a). Redeploy keeps the volume and the data. (Learned on the shared test server, 2026-12-22.)

**Changing a role password later:** change it in the shared variables, Redeploy the database resource (it restarts in
seconds), run `docker exec "$DB" at-roles`, then Redeploy the app.

**If the first start was interrupted** (a missing variable, a full disk), the data directory may exist without the
roles: `docker exec "$DB" at-roles` creates them.

**TLS between the app and the database:** none (`POSTGRES_SSLMODE=disable`, `PGBOUNCER_SERVER_TLS_SSLMODE=disable`).
The connection runs over a Docker network inside the server's kernel and never crosses a wire; whoever could read it
is already root on the server, where the database files and the master key are too. Passwords are still checked
(SCRAM) and the superuser cannot sign in over the network at all.

## 6. The files (the same Cloudflare R2 bucket)

1. The bucket `axemtra` of section 5 step 1. The app writes only under `tenants/`. **Not public.**
2. R2 > Manage API tokens > Create a second token for the app: **Object Read & Write**, this bucket only. Copy the Access Key ID and Secret into
   `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`; `S3_ENDPOINT` and `WEB_FILES_ORIGIN` are
   `https://<account id>.r2.cloudflarestorage.com` (shown on the bucket's page).
3. The bucket's **CORS policy** (Settings > CORS), so browsers can upload with the signed links:

   ```json
   [
     {
       "AllowedOrigins": ["https://app.axemtra.com"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["content-type", "if-none-match"],
       "ExposeHeaders": ["etag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   Without `if-none-match` every browser upload fails (AUDIT B.109).
4. **A second copy of the files** is still to be arranged (backup-and-restore.md section 1: the files are not in the
   database backups, and R2 has no object versioning).
5. **`files.<domain>`** (decision 32) is not used yet: R2's signed upload and download links work only on the
   `r2.cloudflarestorage.com` address, not on a custom domain, so `S3_PUBLIC_ENDPOINT` stays empty (the same address as
   `S3_ENDPOINT`). It is still cookie-less and apart from the app, which is what `files.` was for. A CDN in front of
   the files can take that name later without changing the app.
6. The database backups have their own token (section 5 step 1). Both tokens reach the whole bucket (R2 cannot limit one
   to a folder), but with two, one can be revoked or replaced without stopping the other.
7. **Another bucket, provider or key later** (released in 0.8.9; ED-102): in the operator console > Settings > **Storage**,
   without a redeploy ([operator-console.md](../operator-console.md) section 7d). What is switched on there wins over the
   `S3_*` variables. Another bucket needs the files copied first: [move-files.md](move-files.md). Keep the variables
   filled in, and never delete this bucket: the database backups are in it.

## 7. DNS

At Cloudflare (or the registrar), A records to the server's public IP, **DNS only (grey cloud)**:

| Name | Points to | Why |
| --- | --- | --- |
| `app` | server IP | the app, the API, the QR addresses |
| `@` (the domain itself) | server IP | the website |
| `docs` | server IP | the documentation site |
| `coolify` | server IP | Coolify's panel |
| `status` | Better Stack (a CNAME it gives you), at launch | the status page `status.axemtra.com` (section 14) |

`files.axemtra.com` is reserved (decision 32) and gets no record yet (section 6 step 5). Mail: only
`support@axemtra.com` and the send-only `noreply@axemtra.com` (founder 2026-12-18).

Grey cloud because Let's Encrypt's check and the real visitor addresses (per-address limits, audit rows) both need
the proxy to see the visitor directly. Turning Cloudflare's proxy on later is possible: then Traefik must trust
Cloudflare's addresses and `TRUST_PROXY` becomes 2 (tell me first). Also add the mail provider's SPF, DKIM and DMARC
records. Add an `A` record for `www` too (grey cloud, the same server address): the compose file gets `www.<domain>`
its own certificate and sends it on to `https://<domain>` with a permanent redirect (since 0.8.14).

## 8. Create the application in Coolify

1. Projects > New > `assettracker` > Production > **+ New resource** > **Private repository (with GitHub App)**: install
   Coolify's GitHub App on our repository only.
2. Branch `main`; **Build pack: Docker Compose**; Base directory `/`; Docker Compose location
   `/deploy/coolify/docker-compose.yml`.
3. **Domains**: leave every service's domain field **empty**. The routing is in the file's labels (`traefik.*`), built
   from `APP_DOMAIN`, `SITE_DOMAIN` and `DOCS_DOMAIN`; a domain typed here would add a second router. For the variables in
   the labels to work, set Container labels > "Special characters" to **Keep unescaped** (older versions: untick "Escape
   special characters in labels?"). Coolify's default writes `$$` for `$`, and the proxy then answers 404 everywhere.
4. **Environment Variables** > Developer view: paste `deploy/coolify/.env.example`, then fill in the real values (the
   role passwords as `{{environment.APP_OWNER_PASSWORD}}` and so on, `DATABASE_NETWORK=<database resource id>`
   from section 5 step 6, R2, SMTP, the size values of your server). Mark the passwords, `S3_SECRET_ACCESS_KEY`,
   `SMTP_URL`, `EXPO_ACCESS_TOKEN`, `GOOGLE_OIDC_CLIENT_SECRET` and `MICROSOFT_OIDC_CLIENT_SECRET` as **Locked**
   (hidden in the panel). The Google and Microsoft sign-in keys (ED-98) can stay empty: each button appears only once
   its client id and secret are set (FOUNDER-TODO, "Sign in with Google and Sign in with Microsoft"). Turn on "Include Source Commit in Build"
   (it sets `SOURCE_COMMIT`, the version the api reports).
5. **Connect to predefined network: off**, like the database resource (section 1). The app's pgbouncer, migrate and
   scheduler join the database resource's network by `DATABASE_NETWORK`; so the database is deployed first.

The master key is not a variable: the containers read the server's file (section 2) as `/run/secrets/master_key`.
(Compose can also make a secret from a variable, but it copies it into the container, which a read-only container
refuses: found in the local test.)

## 9. The first deploy

1. **Deploy** (the database resource is already running, section 5). Coolify builds the four images (api once for migrate, api, worker and scheduler; web; site; docs), then
   starts them in order: pgbouncer and clamav, **migrate** (creates every table as `app_owner`, then exits 0), then api,
   worker and scheduler, then web. ClamAV downloads its virus signatures first (2-3 minutes).
2. Watch the deployment log; then each container's log in the resource's page. `migrate` shows as "exited": that is
   right (it runs once per deploy).
3. The checks of section 13.
4. Create our own operator account (the console), from the server:

   ```bash
   SCHED=$(docker ps --format '{{.Names}}' | grep scheduler)
   docker exec "$SCHED" node dist/cli/main.js operator:create --email you@axemtra.com --name "Your Name"
   ```

   It prints a one-time password and the two-step set-up; sign in at `https://app.axemtra.com/operator`.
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
- **Values you can change without a redeploy** (released in 0.8.8; ED-101): the e-mail account and sender, the support
  address in the apps and mails, public sign-up, the company on invoices and the Google and Microsoft keys, in the
  operator console > **Settings** ([operator-console.md](../operator-console.md) section 7c). What is set there wins over
  the variable in Coolify: when a changed variable has no effect, look there first. Keep `SMTP_URL` filled in as the way
  back. The website and the documentation still take `SUPPORT_EMAIL` from Coolify. The **logo and the tab icon** (Settings >
  Branding) show there too, without a redeploy (released in 0.8.9; ED-103): `site` and `docs` ask the api on the stack's
  network (`BRANDING_API_URL`, set in the compose file, nothing to fill in) once a minute and keep the last answer while
  the api restarts. The passwords are encrypted with the
  master key (section 2): with another key they must be entered again. Since 0.8.9 (ED-102) also **the file
  storage** (`S3_*`; section 6 step 7); the web server's list of allowed file addresses follows it, and
  `WEB_FILES_ORIGIN` always stays allowed.

## 11. Rollback

1. **The app is wrong, the data is fine** (the usual case): Coolify > the resource > Deployments > the last good one >
   **Redeploy** (it builds that commit again), or `git revert` the bad merge and deploy. The old code runs on the new
   schema (expand-only migrations).
2. **Sign-up or payments misbehave after launch**: turn public sign-up off in the operator console
   (Settings > General, within a minute; or `SIGNUP_ENABLED=false` and Redeploy when it is not set there) or disable the provider in the operator console; existing customers keep working.
3. **Data damaged** (a bad migration, a mass delete): restore the database to the minute before (section 12:
   `db-restore.sh <database> --time '<moment>'`), then Deploy the app. Everything after that moment is lost for every
   organisation: when only one organisation is affected, use backup-and-restore.md section 5 instead.

## 12. Backups and the restore drill

Everything in [backup-and-restore.md](backup-and-restore.md) applies: pgBackRest to the backup bucket (WAL every
minute, the nightly full backup, the midday differential, 35 days kept), the nightly encrypted logical dump as the
second line, RPO 15 minutes and RTO 4 hours. Not in the database backups: the files (R2, section 6 step 4), the master
key and the backup passphrase (the password manager).

**Restore the database on this server** (the local test runs the same script):

```bash
# 1. the app must not write: Coolify > the app resource > Stop
# 2. restore, as root, in a clone of the repository on the server: the latest state, or --time '<UTC moment>'
DB=$(docker ps -a --format '{{.Names}}' | grep '^postgres-')
deploy/coolify/db-restore.sh "$DB"
# 3. Coolify > the app resource > Deploy; then section 13's checks
docker exec "$DB" pgbackrest check   # archiving continues on the new timeline
docker exec "$DB" at-backup          # a fresh full backup of the new timeline
```

`db-restore.sh` stops the database, moves the current data directory aside on the same volume (nothing is deleted:
remove `/var/lib/postgresql/18.before-restore-*` once the restored database is checked, it takes as much disk again),
restores from the bucket with the container's own image and settings, starts the database (it replays the WAL), waits
until it accepts writes and prints how long each step took. On a **new** server after a disaster: sections 3-5 first
(the database resource starts empty), then the script above, then the app (sections 6-9, with the same master key
file).

**The restore drill on the real server, before the first pilot customer** (launch checklist O3): while there is no
customer data yet, run the restore above on production itself, time it from Stop to the app answering `/readyz`,
check that the operator account and a test organisation are still there, and write the times in backup-and-restore.md
section 7. Then every quarter: backup-and-restore.md section 8 (production restored to a side container, without
touching production).

**What to watch** (Grafana Cloud alerts from [alert-rules.yml](../monitoring/alert-rules.yml), section 14; the
commands are for a look by hand):

| What | Alert | By hand |
| --- | --- | --- |
| Disk space (the database volume, WAL, Docker's images) | `DiskFillingUp`, `DiskAlmostFull` | `df -h /`; `docker system df`; `docker exec "$DB" psql -d app -Atc "select pg_size_pretty(pg_database_size('app'))"` |
| WAL archive lag (the RPO): no WAL in the bucket for 15 minutes, or failing pushes (WAL then piles up on the disk) | `WalArchivingStalled`, `WalArchiveFailing` | `docker exec "$DB" psql -d app -Atc "select last_archived_wal, last_archived_time, failed_count from pg_stat_archiver"` |
| Backup age: no full backup for 26 hours, a failed run or dump | `BackupTooOld`, `BackupRunFailed`, `BackupMetricsMissing`; the Better Stack heartbeat | `docker exec "$DB" pgbackrest info` |
| Memory: a container stopped at its limit | Coolify's notification (stopped container) | `docker stats --no-stream` |

When one fires: [backup-failed.md](backup-failed.md) or [database-full-or-slow.md](database-full-or-slow.md).

## 13. Checks after every deploy

From your laptop (Git Bash), in the repository:

```bash
APP_DOMAIN=app.axemtra.com SITE_DOMAIN=axemtra.com DOCS_DOMAIN=docs.axemtra.com deploy/coolify/smoke.sh
```

It checks, through the real proxy and certificates: `/v1/health` and `/readyz` answer 200 (database, sign-in
database, migrations), the API answers carry HSTS, `/metrics` is not public, the web app, the website and the docs
answer with their Content Security Policy, HSTS and the other headers, a label's QR address opens the app, HTTP goes
to HTTPS, the website may read the price list (CORS), the website and the docs show the operator's logo and tab icon when
they are set (it waits up to about a minute for them), and the docs' API contract names `https://app.axemtra.com`. It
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

1. **Better Stack**: an HTTP monitor on `https://app.axemtra.com/readyz` (expect 200 and `ready`), one on
   `https://axemtra.com/` and `https://docs.axemtra.com/`, the status page on `status.axemtra.com` (its CNAME in
   section 7), the on-call route to your phone.
2. **GlitchTip**: its own Coolify resource (Coolify's one-click service "GlitchTip") on `errors.axemtra.com`; one project
   each for api, web and mobile; `SENTRY_DSN` (api), `WEB_SENTRY_DSN` and `WEB_ERROR_ORIGIN` (web), then Redeploy.
3. **Grafana Cloud**: Grafana Alloy as one more Coolify resource whose compose file names the app resource's network
   (its id, `external: true`), scraping `<api container>:9464`, `<worker container>:9464`, `<scheduler container>:9464` (job names
   `assettracker-api`, `-worker`, `-scheduler`) and the host's node exporter, whose textfile collector reads the backup
   metrics: mount the database resource's volume whose name ends in `_backup-metrics` (`docker volume ls`) read-only
   into Alloy (an external volume). Import [alert-rules.yml](../monitoring/alert-rules.yml). The ops port is reachable
   only inside the server.
4. **Better Stack** also gets a heartbeat for the nightly backup (period 24 hours, grace 2 hours); its URL is the
   database resource's `BACKUP_HEARTBEAT_URL` (Redeploy the database resource after setting it).
5. Coolify's own notifications (Settings > Notifications: e-mail or Telegram) for failed deploys, stopped
   containers and failed scheduled tasks (the backups).

## 15. When something goes wrong

The [runbooks](README.md) apply as written; find the containers with `docker ps --format '{{.Names}}'` (Coolify names
them `<service>-<resource id>`). The usual first steps: the resource's Logs tab, `ops /status` (section 13), the
deployment log. A container that keeps restarting: its log's last lines; the most common causes on a first deploy are a
wrong database password (pgbouncer: "SASL authentication failed"; the same shared variable in both resources, then
`docker exec "$DB" at-roles`, Redeploy), the database not reachable (`DATABASE_NETWORK` must be the
database resource's id, and `POSTGRES_HOST` `postgres`; "network ... could not be found": deploy the database first),
"404 page not found" on every address (the labels are escaped, section 8 step 3) and a missing variable (the deploy stops with
"required variable ... is missing a value"). The database says why it refused a connection in its log
(`docker logs "$DB"`): "no pg_hba.conf entry" means a role or database other than the five roles on `app`.

## 16. Later: moving to a managed database

Kept as the later option (founder 2026-12-18: "we will think later about a managed database"; capacity.md section 8
says when: PostgreSQL alone needs more than half the CPUs, the server needs more than 8 vCPU / 16 GB, or a real
standby is wanted). The app does not change, only its `POSTGRES_*` variables. A short downtime: at the beta's size the
dump and the restore take about a minute each per GB. Rehearse it once on a copy first.

1. **Create** a PostgreSQL 18 cluster at the server's provider, same region, with point-in-time restore of 35 days if
   offered; at least 2 vCPU / 4 GB; connections from the server only ("trusted sources"); a database `app`.
2. **Roles** (the same passwords as today), from the server, as the provider's admin user, on its **private** host:

   ```bash
   docker run --rm -it -v "$PWD/docker/postgres/init:/init:ro" postgres:18 \
     psql "postgres://<admin user>@<private host>:<port>/app?sslmode=require" -v ON_ERROR_STOP=1 \
       -v app_owner_password=<APP_OWNER_PASSWORD> -v app_user_password=<APP_USER_PASSWORD> \
       -v app_operator_password=<APP_OPERATOR_PASSWORD> -v app_identity_password=<APP_IDENTITY_PASSWORD> \
       -v app_retention_password=<APP_RETENTION_PASSWORD> -f /init/01-roles.sql
   ```

   Then in the same `psql`: `grant app_owner, app_retention to <admin user>;` (the restore hands objects to them). A
   "permission denied" or "must be owner": send me the message.
3. **Downtime starts:** Coolify > the app resource > Stop. The dump (the on-server superuser reads every row):
   `docker exec "$DB" pg_dump -Fc -d app -f /var/lib/pgbackrest/move.dump`, then
   `docker cp "$DB":/var/lib/pgbackrest/move.dump .`.
4. **Restore** in three steps. Row-level security is FORCED on the tenant tables, so the rows are loaded by their
   owner, with the force switched off for the load only:

   ```bash
   M="postgres://<admin user>:<admin password>@<private host>:<port>/app?sslmode=require"
   O="postgres://app_owner:<APP_OWNER_PASSWORD>@<private host>:<port>/app?sslmode=require"
   run() { docker run --rm -i -v "$PWD:/w" postgres:18 "$@"; }
   run pg_restore --section=pre-data -d "$M" /w/move.dump
   run psql "$O" -v ON_ERROR_STOP=1 <<'SQL'
   create table public.move_forced as select c.oid::regclass::text as t from pg_class c where c.relforcerowsecurity;
   select format('alter table %s no force row level security', t) from public.move_forced \gexec
   SQL
   run pg_restore --section=data -d "$O" /w/move.dump
   run psql "$O" -v ON_ERROR_STOP=1 <<'SQL'
   select format('alter table %s force row level security', t) from public.move_forced \gexec
   drop table public.move_forced;
   SQL
   run pg_restore --section=post-data -d "$M" /w/move.dump
   ```

   Compare a few counts with the old database (`select count(*) from app.asset`, from
   `identity.tenant_directory`). Logical replication would shorten the downtime to seconds, but its apply process is
   bound by the forced row-level security too and needs a role with `BYPASSRLS`, which managed services rarely give:
   not worth it at the beta's size.
5. **Switch the app:** `POSTGRES_HOST=<private host>`, `POSTGRES_PORT`, `POSTGRES_SSLMODE=no-verify` (or
   `verify-full` with the provider's CA), `PGBOUNCER_SERVER_TLS_SSLMODE=require`; Deploy; section 13's checks.
   **Downtime ends.** `DATABASE_NETWORK` keeps the old resource's id as long as that resource exists (step 6).
6. **Backups** are then the provider's (check its point-in-time restore). Keep the on-server database resource
   **stopped, not deleted**, for two weeks, then delete it with its volumes; keep the backup bucket until its newest
   backup is 35 days old. The second line (a nightly logical dump to R2) then needs a role that can read past
   row-level security on the managed database: to check with the chosen provider.

## 17. A small shared server for testing

For a **small group of invited testers** on a server that **other live projects already use** (ED-104, AUDIT B.145; 4 CPUs,
7.8 GB of memory of which about 4.2 GB are free, 38 GB of free disk). It is the full product: virus scanning, backups,
mail, the website and the docs. The founder's step-by-step checklist for it, with placeholders for the server's own
values, is [coolify-shared-server-checklist.md](coolify-shared-server-checklist.md). Three things differ from the
sections above:

- **Nothing is built on the server.** GitHub builds the images after every check has passed and keeps them in its
  *registry* (GitHub Packages, `ghcr.io`); the server only downloads them. A build needs 2-3 GB of memory and every CPU for
  10-20 minutes: the other projects would feel it.
- **Smaller limits**: at most 3.9 GiB together. When the CPUs are busy the other projects go first, and when the server
  runs out of memory our containers are stopped before theirs.
- **Search engines are told not to list it** (`SEARCH_NOINDEX=true`). Public sign-up is off, as always before the launch.

The files are `small-server.yml`, `small-server-database.yml` and their two `.env.example` files in `deploy/coolify/`.
They are made from the normal ones by `small-server.mjs`; nobody edits them.

### The rules on this server

Work **only inside the project "Axemtra"**. Never press, because each of these touches the other projects too:

- anything under **Servers** that changes something: Proxy > Restart or Stop, Docker cleanup, Validate, Settings;
- **Settings** of Coolify itself, updates of Coolify;
- in a terminal: `docker system prune`, `docker restart` or `docker stop` of a name without our resource id, `reboot`.

### Step 1: look first, change nothing

1. **The proxy.** Servers > the server > **Proxy**: it must say **Traefik** and "running". If it says **Caddy** or
   "none", stop and tell me: our addresses are written for Traefik.
2. **Memory and disk.** Servers > the server > **Terminal**:

   ```bash
   free -h      # "available" should be 3 GB or more; the line "Swap" says if there is any
   df -h /      # 15 GB or more free
   uname -m     # x86_64 (our images are not made for ARM)
   ```

3. **The version of Coolify** (bottom left). Send it to me if a button below has another name.

### Step 2: the images

1. Images are built for a release tag (`v*`) or by hand (Actions > **CI** > **Run workflow** on `main`, both boxes
   ticked), not on every push. That run must be green, with the five **Publish ...** jobs (api, web, site, docs,
   postgres).
2. Open that run's commit and copy its **full id** (40 letters and digits). This is the `IMAGE_TAG` below.
3. GitHub > the organisation > **Packages**: `asset_management/api`, `web`, `site`, `docs`, `postgres`. Each one that says
   **Private** (new packages usually do): open it > Package settings > Change visibility > **Public**. The repository itself
   is public today and the images hold no password or key, so this shows nothing new, and the server then needs no sign-in.

   If they must stay private, the server needs a sign-in to `ghcr.io`. **Ask me first:** a server keeps one sign-in per
   registry, and a second one for `ghcr.io` would replace the one another project may be using.

### Step 3: secrets, bucket, mail, addresses

1. **Secrets:** section 2, on your own computer, into the password manager. New ones, not those of another server.
2. **The master key file.** Servers > the server > **Terminal**, the four lines of section 2 (`/data/assettracker/master_key`).
   It is a new folder; nothing else uses it.
3. **The bucket** and its two tokens: section 5 step 1 and section 6.
4. **Mail:** the `SMTP_URL` of the mail provider.
5. **DNS** (section 7): `app`, `@` and `docs` to this server's address, grey cloud. **Not** `coolify`: this Coolify is not
   ours. If the domain already shows another page, tell me before you change `@`.

### Step 4: the database

1. Projects > **Axemtra** > Production > **+ New** > **Public Repository** (it needs no GitHub App, so nothing of the other
   projects is touched). The repository's address, branch `main`, **Build Pack: Docker Compose**, Base Directory `/`, Docker
   Compose Location **`/deploy/coolify/small-server-database.yml`**. Leave every domain field empty.
2. In the resource's settings check three switches:

   | Setting | Must be |
   | --- | --- |
   | Predefined network ("Connect to predefined network") | **off** |
   | Auto deploy | **off** |
   | Preview deployments | **off** |

3. **Environment Variables** > Developer view: paste `deploy/coolify/small-server-database.env.example`. Fill in the passwords,
   the bucket and `BACKUP_CIPHER_PASS`, and **`DB_IMAGE_TAG`** = the commit id of step 2. Leave the size values as they
   are. Lock the secrets.
4. **Deploy.** The log must say "Pulling", not "Building". The container turns green in about a minute.
5. **Write down the resource's id**: the last part of the page's address, after `/application/` (24 letters and digits).
6. **Start the backups** (Terminal of the server). Other projects may have a `postgres-...` container too, so always with our id:

   ```bash
   DB=$(docker ps --format '{{.Names}}' | grep '^postgres-PUT_THE_ID_HERE')
   echo "$DB"                          # exactly one name
   docker exec "$DB" at-stanza-init
   docker exec "$DB" at-backup
   docker exec "$DB" pgbackrest info   # status: ok
   ```

7. The three **scheduled tasks** of section 5 step 8. Choose a minute that no other project uses for its own backup.
   Do not change Coolify's time zone for it: ask me to convert the times if Settings shows another zone than yours.

### Step 5: the app

1. Projects > **Axemtra** > Production > **+ New** > **Public Repository**, as in step 4, with the Docker Compose Location
   **`/deploy/coolify/small-server.yml`**. Leave every domain field empty.
2. The same three switches **off**, and one more:

   | Setting | Must be |
   | --- | --- |
   | Container labels, "Special characters" (older versions: "Escape special characters in labels?") | **Keep unescaped** (older: **off**) |

   Without it the proxy sees the text `${APP_DOMAIN}` instead of our address, and every page answers "404 page not found".
3. **Environment Variables** > Developer view: paste `deploy/coolify/small-server.env.example`. Fill in:
   - `IMAGE_TAG`: the commit id of step 2;
   - `DATABASE_NETWORK`: the database resource's id of step 4; `POSTGRES_HOST=postgres` stays;
   - the five role passwords (the same as the database's), the bucket, `SMTP_URL`.

   Leave `APP_DOMAIN`, `SITE_DOMAIN`, `DOCS_DOMAIN` and `SUPPORT_EMAIL` as they are: they are built into the images. Lock the secrets.
4. **Deploy.** Again "Pulling", not "Building" (about 2 GB the first time). `migrate` ends with "exited (0)": that is right.
5. **Checks**, from your computer (Git Bash, in the repository):

   ```bash
   NOINDEX=1 APP_DOMAIN=app.axemtra.com SITE_DOMAIN=axemtra.com DOCS_DOMAIN=docs.axemtra.com deploy/coolify/smoke.sh
   ```

   It must end with `smoke: all checks passed`. Then open the other projects' pages once: they must work as before.
6. **Our operator account:** section 9 step 4, with our id: `SCHED=$(docker ps --format '{{.Names}}' | grep '^scheduler-PUT_THE_APP_ID_HERE')`.
7. **The testers:** operator console > Organisations > create one for each and invite its owner.

### Step 6: a new version, and back

- **Update:** wait until the release's CI run (step 2) is green, put the new commit id into `IMAGE_TAG` of the app, Save, **Deploy**. Testers see
  "can't reach the server" for up to a minute. Never deploy an id whose Publish jobs are not green: older versions
  of Coolify stop the running app before they notice that an image is missing.
- **Back:** the old id into `IMAGE_TAG`, Deploy. The database keeps its newer tables, which the older version can use.
- **The database's `DB_IMAGE_TAG` stays** as it is until I tell you: changing it restarts the database. When I do (for
  example for security fixes in the database image, AUDIT B.146), follow "A new database image" below.
- **Disk:** each version is about 2 GB. Remove an old one by its exact name (Terminal):
  `docker image ls | grep asset_management`, then `docker image rm <name>:<old commit id>`.
- **Stop everything:** first the app resource, then the database resource, **Stop**. The data stays.

#### A new database image (`DB_IMAGE_TAG`)

The database resource runs its own image (PostgreSQL 18 with pgBackRest). A new one keeps the data where it is: the same
volume, the same PostgreSQL major version (18) and the same pgBackRest, so the data and every backup stay readable by the
old and the new image alike. But **the database restarts**: for about a minute the app answers with errors.

1. **When:** a quiet hour (tell the testers), and not within 15 minutes of a scheduled backup task. The CI run of step 2 must be green
   for the new commit id, including **Publish postgres image** (it scans the image and stops at a fixable serious finding).
2. **A backup first** (Terminal of the server, with our id as in step 4), and write down the current `DB_IMAGE_TAG` (the way
   back):

   ```bash
   DB=$(docker ps --format '{{.Names}}' | grep '^postgres-PUT_THE_ID_HERE')
   echo "$DB"                          # exactly one name
   docker exec "$DB" at-backup         # a full backup and the logical dump, about a minute
   docker exec "$DB" pgbackrest info   # status: ok, a full backup from a minute ago
   docker exec "$DB" pgbackrest check  # archiving works
   ```

   If any of the three fails: stop here and send me the output.
3. **Change it:** the **database** resource (not the app) > Environment Variables > `DB_IMAGE_TAG` = the new commit id >
   Save > **Deploy**. The log must say "Pulling"; the container turns green in about a minute.
4. **The checks after.** The container has a new name after a deploy, so look it up again:

   ```bash
   DB=$(docker ps --format '{{.Names}}' | grep '^postgres-PUT_THE_ID_HERE')
   docker inspect -f '{{.Config.Image}}' "$DB"         # ends with the new commit id
   docker exec "$DB" psql -X -At -c 'show server_version'   # 18.something
   docker exec "$DB" pgbackrest version                # the same as before, unless I told you otherwise
   docker exec "$DB" pgbackrest info                   # status: ok, and the backup of step 2 is listed
   docker exec "$DB" pgbackrest check                  # archiving works from the new image
   ```

   Then `smoke.sh` from your computer, as in step 5. If it still fails two minutes after the database turned green,
   **Redeploy the app resource** (it joins the database's network again) and run `smoke.sh` once more.
5. **Back**, if anything above fails: the written-down `DB_IMAGE_TAG`, Save, Deploy, and the checks of step 4 again. Nothing
   is lost: both images read the same data and the same backups.

Tested locally: `DB_IMAGE_FROM=<the old image> deploy/coolify/local-test.sh` starts the database on the old image, backs up
with it, moves to the new image the same way and checks `pgbackrest info`, `archive-get` of WAL the old image archived,
`pgbackrest verify` and a full restore from the old image's backup (AUDIT B.146).

### How much memory it needs

Measured on my machine with exactly these limits and no swap (AUDIT B.145), in MiB:

| Container | Limit | At rest | Light use (10 people, uploads) | Highest seen |
| --- | ---: | ---: | ---: | ---: |
| clamav (virus scanner) | 1,408 | 950-1,016 | 952 | 1,132 |
| postgres | 768 | 94 | 127 | 252 |
| api | 512 | 269 | 356 | 378 |
| scheduler | 448 | 336 | 308 | 365 |
| worker | 448 | 243 | 242 | 286 |
| web, site, docs | 128 + 96 + 96 | 87 | 91 | 74 each |
| pgbouncer | 64 | 8 | 8 | 12 |
| **Together** | **3,968** | **about 2,050** | **about 2,080** | **about 2,600** if all came at once |

(`migrate`, up to 512, runs only during a deploy, while the api, worker and scheduler are stopped.) PostgreSQL's use grows with
the data, up to its limit.

- **Once a day the virus scanner loads its new signatures.** For about 45 seconds no file is scanned; an upload in that time
  waits and is then scanned as usual (28 seconds in the test). It needs no extra memory for it.
- **If the server gets short of memory** (`free -h` shows less than 500 MB "available"): stop our app resource first, then
  look. Do not turn the virus scanner off to save memory: without it no upload ever becomes "clean".
- **More testers or the first customer:** the own server of section 3. This one has no spare capacity and shares its fate
  with the other projects.

## Tested locally

`deploy/coolify/local-test.sh` runs these exact files on a development machine: the app's file, the database's file
itself (not a stand-in: the same image, settings, read-only container, `pg_hba.conf` and roles made on the first
start), and stand-ins for what is outside the server (MinIO over HTTPS for the backup bucket, MinIO for the files
bucket, Mailpit for SMTP, Traefik with Coolify's entry point names for Coolify's proxy), fake domains reached with
`curl --resolve`. It checks the containers (non-root, read-only, no capabilities, healthy, no published port; the
superuser refused over the network), runs `smoke.sh` including a full self-service sign-up, then the backups: the
stanza, a full backup with the logical dump, a second sign-up that only the archived WAL holds, the database's volume
**deleted**, `db-restore.sh` into a new volume, timed until the app answers again, the second organisation still
there, archiving going on, and `smoke.sh` once more on the restored database (AUDIT B.128 has the numbers).
`SMALL=1 deploy/coolify/local-test.sh` runs the same with the files and limits of section 17 (AUDIT B.145).

What only the real server can show: Coolify's handling of the labels, of the database's network joined by the app
(tested with files changed the way Coolify's source changes them, AUDIT B.145), of the master key's file mount and the one-shot `migrate`; its scheduled
tasks running the backups as the container's user; Let's Encrypt; R2 as pgBackRest's repository (HTTPS to
`<account>.r2.cloudflarestorage.com`, path style, region `auto`) and the restore's speed from it; R2's CORS and signed
links for the files; the memory and disk numbers of section 3 on the real machine (AUDIT B.126, B.128).
