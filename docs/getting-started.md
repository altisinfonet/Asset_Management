# Getting started: run, rebuild and test Axemtra

A practical guide to starting the whole stack on your machine, rebuilding after changes, and
running the checks. For deeper reference (environment variables, recipes, every e2e mode) see
[engineering/developer-guide.md](engineering/developer-guide.md).

## 1. One-time setup

| Need           | Version                     | Notes                                                                          |
| -------------- | --------------------------- | ------------------------------------------------------------------------------ |
| Node.js        | 24 (minimum 22.13)          | `node --version`                                                               |
| pnpm           | 12                          | `corepack enable` then `corepack prepare pnpm@latest --activate`               |
| Docker Desktop | 24+ with Compose v2         | **Docker Desktop must be running** before any `docker compose` command         |
| Shell          | Git Bash or PowerShell      | Both work; see Troubleshooting for a Git Bash quirk                            |
| Chrome         | any recent                  | Only for the browser test suites                                               |

```bash
cd E:\Sayak\asset_tracker
pnpm install
cp .env.example .env        # optional; only needed to change ports or settings
```

## 2. What runs where

| Part                                      | What it is                                                       | Runs in                         |
| ----------------------------------------- | ---------------------------------------------------------------- | ------------------------------- |
| **api** (3000)                            | NestJS backend                                                   | Docker                          |
| **worker**                                | Background jobs (sending email, outbox delivery)                 | Docker, same image as api       |
| **scheduler**                             | Timed jobs and database maintenance                              | Docker, same image as api       |
| **migrate**                               | Applies database migrations and seeds demo data, then exits      | Docker, runs automatically      |
| **postgres** (5433) / **pgbouncer** (6432) | Database and connection pooler                                   | Docker                          |
| **mailpit** (8025)                        | Catches every email the app sends; view it in the browser        | Docker                          |
| **minio** (9000 / 9001)                   | S3-compatible file storage                                       | Docker                          |
| **clamav** (3310)                         | Virus scanner (clamd) for uploaded files; first start downloads its signatures (a minute or two) | Docker |
| **web** (3001)                            | Next.js website (static export)                                  | Your machine, or Docker (4b)    |
| **mobile** (8081)                         | The phone app's development server (Metro), opened in Expo Go     | Your machine (section 4)        |

## 3. Start everything (the normal way)

```bash
# 1. Backend, database, email catcher
docker compose up -d --build

# 2. Wait until it is ready (repeat until it says "status":"ready")
curl http://localhost:3000/readyz

# 3. Build the website (always via turbo, so shared packages are rebuilt first)
pnpm turbo run build --filter=@assettracker/web

# 4. Serve the website and forward /v1 API calls to the backend
node apps/web/scripts/serve-static.mjs apps/web/out --port=3001 --proxy=http://localhost:3000
```

Open **http://localhost:3001**. Every demo user's password is `Demo-Passw0rd-2026`.

The server sends the app's Content Security Policy (since 0.8.5, ED-92): pictures and attachments may only come from
the files address, `http://localhost:9000` unless you pass another one (`--files-origin=http://192.168.1.101:9000`, or
`WEB_FILES_ORIGIN`). With `--proxy` it also allows the storage set in the operator console (released in 0.8.9). A
blocked picture shows a CSP message in the browser console.

| User                      | Role                                     | Sign-in                                                                                 |
| ------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `owner@acme.example`      | Administrator                            | Password + authenticator code. Setup key: `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`            |
| `admin@acme.example`      | Asset manager                            | Password only                                                                           |
| `technician@acme.example` | Technician                               | Password only                                                                           |
| `viewer@acme.example`     | Viewer (read-only)                       | Password only                                                                           |
| `…@globex.example`        | Same users in a second organisation      | Use it to check that one organisation cannot see another's data                         |

Emails (invitations, password resets) appear at **http://localhost:8025**.

**The demo data.** Each organisation has 200 assets (laptops, desktops, monitors, phones, network gear) with places,
departments, people and check-outs, repairs, accessories and consumables, a loaner cart of ten Chromebooks and
**13 software licences** with seats for people and computers (guide [14](guides/14-software-licences.md)): Adobe
Creative Cloud expires in 20 days, Zoom Workplace Pro expired 10 days ago, AutoCAD LT has every seat in use and Visual
Studio Professional is over-assigned; the keys are fake (`DEMO-...`) and stored encrypted. Dates are counted from the
day the data was created. A stack created before a kind of demo data existed gets it on its next
`docker compose up -d --build` (the `migrate` log says `demo licences: 13 added`); running it again adds nothing and
never changes what you edited. The scheduler raises the expiry and warranty alerts (bell, digest) when it starts and
once a day; to run the job now:
`docker compose run --rm --entrypoint node scheduler dist/cli/main.js alerts:expiry --slug acme`.

## 4. Three ways to run the website, and the other apps

| Mode                                   | Command                                                                                     | Use it for                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **a. Production build** (section 3)    | `pnpm turbo run build --filter=@assettracker/web`, then `node apps/web/scripts/serve-static.mjs apps/web/out --port=3001 --proxy=http://localhost:3000` | Testing exactly what ships. Rebuild after every change.                                      |
| **b. Dev server, hot reload**          | `pnpm --filter @assettracker/web dev` (or `docker compose --profile web up -d`)             | Day-to-day frontend work. Changes appear instantly; `/v1` is proxied to `localhost:3000`.    |
| **c. Mock mode, no backend needed**    | `pnpm --filter @assettracker/web dev:mock`                                                  | UI work with Docker stopped. Uses a built-in fake API with sample data.                      |

Mock mode has its own accounts: password `correct horse battery staple`, authenticator code always
`123456`; the account list is in `apps/web/src/mocks/fixtures.ts`.

### Open the app from another device on your network

By default the app works at `http://localhost:3001` only. From another machine (`http://192.168.1.101:3001`) sign-in
does not stick: the session cookie is `Secure`, and a browser keeps a `Secure` cookie over plain HTTP only on
`localhost`. For local development you can switch that off (never in production, the API refuses to start with it):

1. In `.env` (copy `.env.example` when you have none) set, with your machine's LAN address:

   ```
   SESSION_COOKIE_SECURE=false
   WEB_BASE_URL=http://192.168.1.101:3001
   ```

   `WEB_BASE_URL` makes the links in invitation and password-reset mails point at the LAN address. Attachments and
   photos are served by MinIO; for them to open from the other device also set
   `S3_PUBLIC_ENDPOINT=http://192.168.1.101:9000` and allow port 9000 in the firewall.

2. `docker compose up -d` recreates the api, worker and scheduler with the new settings (no rebuild needed). The API
   log says `SESSION_COOKIE_SECURE=false ...` as a reminder.
3. Serve the website as usual (binds every interface), with the files address of step 1: `node apps/web/scripts/serve-static.mjs apps/web/out --port=3001 --proxy=http://localhost:3000 --files-origin=http://192.168.1.101:9000`.
   For the dev server (4b) add `DEV_ALLOWED_ORIGINS=192.168.1.101` to `.env` (a comma list), otherwise Next blocks
   its assets and hot reload for that address.
4. Open `http://192.168.1.101:3001` on the other device and sign in. `http://localhost:3001` keeps working.
5. **Windows firewall:** allow inbound TCP 3001 for the Private profile (PowerShell as administrator):

   ```powershell
   New-NetFirewallRule -DisplayName "Asset Tracker web (dev)" -Direction Inbound -Protocol TCP -LocalPort 3001 -Action Allow -Profile Private
   ```

   If the network is classed as Public, change it to Private (Settings > Network) or add `Public` to `-Profile`. Remove
   the rule when you are done: `Remove-NetFirewallRule -DisplayName "Asset Tracker web (dev)"`.

Only the cookie name and the `Secure` flag change (`at_session` instead of `__Host-at_session`); `HttpOnly`,
`SameSite=Lax`, the CSRF header and server-side sessions are the same. Sign in again after switching, an old cookie is
not read. Anything beyond your own trusted network needs **HTTPS** instead: put a TLS reverse proxy in front (for
example Caddy with a local certificate, or `mkcert`) and keep `SESSION_COOKIE_SECURE=true`; browsers then accept the
cookie from any address. To go back, remove the two lines and run `docker compose up -d` again.

### The public website (3005) and the documentation site (3006)

Two more sites, not in Docker: the public website (`apps/site`: home page, prices, legal pages, in five languages) and
the documentation site (`apps/docs`: the user guides, the developer pages, the changelog and the API reference). Each
runs on its own port next to the app, in its own terminal:

```bash
# hot reload, for day-to-day work (Ctrl+C stops it)
pnpm --filter @assettracker/site dev      # http://localhost:3005  (/hi/, /es/, /fr/, /de/ for the other languages)
pnpm --filter @assettracker/docs dev      # http://localhost:3006  (the search box needs the build below)

# what ships: build through turbo (shared packages first), then serve the build
pnpm turbo run build --filter=@assettracker/site
pnpm --filter @assettracker/site serve    # http://localhost:3005
pnpm turbo run build --filter=@assettracker/docs
pnpm --filter @assettracker/docs serve    # http://localhost:3006, with search
```

`serve` takes the operator's logo, tab icon and name from the API at `http://localhost:3000` (Settings > Branding in the
operator console); with the API stopped the sites show the built-in Axemtra look. Their links to the app point at
`http://localhost:3001`. The website keeps its guides on its own `/help/` pages unless it is built with
`NEXT_PUBLIC_SITE_DOCS_URL=http://localhost:3006`; then its "Docs" link and the guide links open the documentation site.
After a change of a guide in `docs/guides` or `docs/developers`, the docs dev server shows it on reload; a served build
needs the build step again. More: [developer guide](engineering/developer-guide.md), "Write or preview a documentation
page".

### The phone app (Expo Go, port 8081)

The phone app (`apps/mobile`) runs from this PC on your phone in **Expo Go**, Expo's free test app (for SDK 58), with
the phone and the PC on the same Wi-Fi. Once, copy `apps/mobile/.env.example` to `apps/mobile/.env` (never committed)
and set your PC's LAN address in `EXPO_PUBLIC_API_URL=http://192.168.1.101:3001` (the web app's `/v1` proxy; port 3000,
the API itself, works too). Without `.env` the app talks to the Cloud address. Then, with the backend running
(section 3):

```bash
pnpm install                                            # after every git pull
pnpm --filter "@assettracker/mobile^..." run build      # the shared packages the app uses, once after each update
pnpm --filter @assettracker/mobile start                # Metro on port 8081 (LAN); prints a QR code. Ctrl+C stops it
```

Scan the QR code: on an iPhone with the **Camera** app, on Android inside **Expo Go** (**Scan QR code**); or type the
`exp://192.168.1.101:8081` address it prints in Expo Go. The first load takes up to a minute. After a change of
`apps/mobile/.env`, restart with `pnpm --filter @assettracker/mobile start --clear`. When the phone cannot reach the PC
(another network, a strict firewall), `pnpm --filter @assettracker/mobile start:tunnel` goes through Expo's tunnel
instead. Sign in with the demo users above. Step by step, with what to try and what to do when something goes wrong:
[guide 10](guides/10-mobile-app-testing.md). The phone app's checks: `pnpm --filter @assettracker/mobile test`
(also part of `pnpm turbo run lint typecheck test build`, section 7).

## 5. Rebuilding after changes

| What changed                                       | What to run                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Backend code** (`apps/api/src`)                  | `docker compose up -d --build` (rebuilds the image, restarts api, worker and scheduler)                            |
| **New database migration** (`apps/api/migrations`) | `docker compose up -d --build` applies it automatically, or `docker compose run --rm migrate`                      |
| **Website code**                                   | Dev mode (4b): nothing, it reloads. Production build: rerun `pnpm turbo run build --filter=@assettracker/web`, stop the running server (Ctrl+C) and start it again with `node apps/web/scripts/serve-static.mjs apps/web/out --port=3001 --proxy=http://localhost:3000` |
| **API contract** (`docs/engineering/openapi.yaml`) | `pnpm --filter @axemtra/api-client generate`, then rebuild the website                                        |
| **After `git pull`**                               | `pnpm install` → `docker compose up -d --build` → `pnpm turbo run build --filter=@assettracker/web`                |
| **Phone app code** (`apps/mobile`)                 | Nothing: Expo Go reloads when you save. A change in `packages/*`: `pnpm --filter "@assettracker/mobile^..." run build`, then press `r` in the Metro terminal |
| **Want fresh demo data**                           | `docker compose down -v` then `docker compose up -d --build` (**wipes your local database**)                       |

## 6. Everyday Docker commands

```bash
docker compose ps                     # what is running and whether it is healthy
docker compose logs -f api worker     # follow logs
docker compose stop                   # stop, keep data
docker compose down                   # remove containers, keep data
docker compose down -v                # remove everything including the database
```

### Your operator console account (`/operator`)

Operator accounts exist only through the command line, never through a screen. On the local stack the `migrate`
service has the database owner URL and the master key, so run the commands there (`-p assettracker` is the
founder's stack; leave it out if your folder is already called `assettracker`):

```bash
# the first account: prints a password and an authenticator (TOTP) key ONCE
docker compose -p assettracker run --rm --entrypoint node migrate dist/cli/main.js operator:create --email you@example.com --name "Your Name"

# forgot the password or lost the phone: a NEW password AND a NEW authenticator key, all sessions ended
docker compose -p assettracker run --rm --entrypoint node migrate dist/cli/main.js operator:reset --email you@example.com

# who can sign in / stop someone signing in
docker compose -p assettracker run --rm --entrypoint node migrate dist/cli/main.js operator:list
docker compose -p assettracker run --rm --entrypoint node migrate dist/cli/main.js operator:disable --email you@example.com
```

After `operator:reset`, put the new password in your password manager and replace the account in the authenticator
app with the new key (the old codes stop working). Then clear the terminal: the password and key are shown only once.
Everything else about the console: [operator-console.md](engineering/operator-console.md).

## 7. Checks and tests

```bash
pnpm format:check                                  # formatting
pnpm turbo run lint typecheck test build           # everything the CI "check" job runs
pnpm format                                        # auto-fix formatting
```

| Suite                              | Command                                                              | Needs                                  |
| ---------------------------------- | -------------------------------------------------------------------- | -------------------------------------- |
| Website against the fake API       | `PW_CHANNEL=chrome pnpm --filter @assettracker/web test:e2e`         | Chrome                                 |
| Website against the real backend   | `PW_CHANNEL=chrome pnpm --filter @assettracker/web test:e2e:real`    | `docker compose up` running            |
| Backend end-to-end (direct/pooled) | see [developer guide §5](engineering/developer-guide.md) for the env | `docker compose up` running            |

The backend end-to-end suite runs at most six test files at a time (`apps/api/vitest.e2e.config.ts`, override with
`E2E_MAX_WORKERS`): every file is a database client, and the dev stack (PgBouncer pool of 16, Postgres
`max_connections=300`) is sized for that. After pulling a change of `docker/pgbouncer/pgbouncer.ini` or the Postgres
settings, recreate the containers: `docker compose up -d` and `docker compose restart pgbouncer`.

## 8. Ports

| Port | Service                                                                            |
| ---- | ---------------------------------------------------------------------------------- |
| 3000 | API (`/v1/health`, `/readyz`, `/v1/openapi.json`)                                  |
| 3001 | Website (the app)                                                                  |
| 3005 | Public website (`apps/site`), not in Docker (section 4)                            |
| 3006 | Documentation site (`apps/docs`), not in Docker (section 4)                        |
| 8081 | The phone app's development server (Metro, Expo Go), not in Docker (section 4)     |
| 5433 | Postgres, direct (not 5432, which is often taken)                                  |
| 6432 | PgBouncer                                                                          |
| 8025 | Mailpit (emails); SMTP on 1025                                                     |
| 9001 | MinIO console (`minioadmin` / `minioadmin-dev`); S3 API on 9000                    |
| 3310 | ClamAV daemon (clamd), published on localhost only                                 |

Change any of them in `.env`: `API_PORT`, `WEB_PORT`, `POSTGRES_PORT`, `PGBOUNCER_PORT`,
`MAILPIT_SMTP_PORT`, `MAILPIT_UI_PORT`, `MINIO_PORT`, `MINIO_CONSOLE_PORT`, `CLAMD_PORT`.

Uploaded files (attachments, photos) go to MinIO and are scanned by ClamAV before anyone can download
them: a new upload shows `scan_status: pending` until the `worker` has scanned it (a few seconds once
ClamAV is `healthy`; `docker compose ps` shows it). To develop without ClamAV, stop it and set
`SCAN_REQUIRED=false` for the api and worker: uploads are then marked clean without a scan and a
`attachment.scan_skipped` audit row records it. Design: [ADR 0006](adr/0006-files-scanning-and-thumbnails.md).

The browser uploads straight to MinIO with a presigned URL, so the S3 endpoint the api signs for
(`S3_PUBLIC_ENDPOINT`, `http://localhost:${MINIO_PORT}`) must be reachable from your browser: if you change
`MINIO_PORT` in `.env`, the compose file follows it. The **first ClamAV start downloads the signature
database and can take several minutes** (it needs internet and 1-2 GB of RAM); uploads wait as `pending`
until it is `healthy`. The signatures live in the `clamdata` volume, so later starts are fast.

### What is new in the website (M2 wave 2)

| Page (signed in as the demo `admin@acme.example`)   | What to try                                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Assets** > select rows > **Print labels**            | Pick a sheet template, start the batch: it renders in the background (worker); the dialog polls and offers the PDF when it is ready. A notification arrives too. |
| **Stock** (`/stock`)                                    | Accessories (check out several units, return some) and consumables (**Receive**, **Use**, and **Save count** with a note). Use units until the count falls below the minimum: the stock managers get a "Low stock" notification. |
| **Repairs** (`/repairs`)                                | Open a repair on an asset (its status changes, "restore" on completion), complete it with a cost.    |
| **Bell** in the header, user menu (top right) > **Notification settings** | The in-app list, mark read, and per type choose in-app and email (immediate, daily digest, off). **Settings > Notifications** (administrators) turns types off or re-addresses them to other roles. |
| **Assets** > **Views**, **Export**                     | Save the current filters as a personal view and share it with the organisation (needs `view:share`); export the list as CSV (needs `export:run`), the file is ready after a few seconds and removed after 24 hours. |
| **Account > Security**                                 | Shows whether the organisation policy requires two-step verification for you.                        |

### Departments (added 2026-11-24)

| Page (signed in as the demo `admin@acme.example`)   | What to try                                                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Settings > Departments**                          | The demo departments (IT, Science, Mathematics, Administration, Library, Facilities) with how many people and assets each holds. Add, rename, archive; archiving a department that is in use names what uses it and offers to merge it into another one (needs `department:manage`; every role can read the list). |
| **People** > Add or Edit person, **Assets** > Add or Edit asset, bulk edit | Choose the department from the list instead of typing it; the asset department is the owner / cost centre, **Location** stays where it is. Filter both lists by department. |

Departments that existed as free text on people before this change were turned into departments by migration `0100`
(one per distinct spelling, ignoring case and spaces) and the people were linked to them.

### The asset's photo (0.3.2)

**Assets** > open an asset > **Edit**: under **Photo**, **Add photo** and pick a picture (JPEG, PNG, WebP or GIF, up to
the organisation's upload size). It is uploaded and checked for viruses at once and says **Ready**; **Save** makes it the
asset's photo. On **New asset** the picture waits in the form and goes up right after the asset is created. **Replace
photo** and **Remove photo** act on **Save**; the earlier file stays under the asset's **Attachments** tab, where the
current photo is marked **Asset photo** (delete it there only after removing it as the photo). The asset page shows the
photo at the top, next to the title; click it for the full picture. The phone's asset card shows the same photo when
`S3_PUBLIC_ENDPOINT` is the PC's LAN address (see "Open the app from another device on your network" above and
[guide 10](guides/10-mobile-app-testing.md)).

### Loaner pools in a school (M2 wave 3; Loaners menu)

A loaner pool is a cart of spare devices. Nothing in the schema is school-specific: map what you have like this.

| In the school                    | In the Asset tracker                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Student ID (the scanned badge)   | The person's **Employee ref** (People > Add person). Scanning or typing it at the loaner desk finds the person; the e-mail address works too. Set the person's **Kind** to `student`. |
| Homeroom / class                 | The person's **Department** (one department per homeroom, or per grade) or the person's **Location** (the room). |
| Device number, cart number       | The asset's **Asset tag** (for example `CB-014`; the tag is what the label and the desk scan). A cart number can be a custom field on the category, or simply the pool's name. |
| The cart                         | A loaner pool, with the cart's room as its **Home location**: a returned device goes back there.         |

How long a loan runs, in this order: the date typed at the desk, the pool's **Default loan length**, the organisation's
**Default expected return** (Loaners > Pools > Loan defaults; Settings > Custody), else 7 days; never longer than the pool's
**Maximum loan length**. "Lend the next device" gives the device that has been in the cart the longest (the one never lent
first; ties by tag), so the devices wear evenly.

Reminders: a borrower with a login gets the due-soon and overdue messages in the bell and by e-mail (as set in Account >
Notifications). A borrower **without** a login gets the e-mail only, when the pool's **E-mail borrowers without a login**
option allows it: by default employees, contractors and external people yes, **students no**; choose "always" or "never" per
pool. Overdue loans always also go to the pool's owner (or, without one, to everybody who may manage loaners).

**Notification emails** are caught by Mailpit like every other mail: open http://localhost:8025 (port
`MAILPIT_UI_PORT`). Immediate notifications arrive as soon as the worker has processed the event (a second or two);
digest mails are sent once a day by the scheduler. If nothing arrives, check `docker compose logs worker`: the
outbox relay (events to notifications) and the `label.render` / `export.run` jobs run in the worker role.

## 9. Troubleshooting

| Symptom                                                                                | Fix                                                                                              |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Website build fails with "Export … doesn't exist" or "Can't resolve @assettracker/…"   | You built only the website. Use `pnpm turbo run build --filter=@assettracker/web`.               |
| `docker compose` says it cannot connect                                                | Start Docker Desktop.                                                                            |
| `/readyz` is not 200                                                                   | `docker compose logs migrate api` and look for a failed migration.                               |
| Build fails mentioning `mockServiceWorker.js`                                          | Delete `apps/web/public/mockServiceWorker.js` (left behind when mock mode is force-killed).      |
| A port is already in use                                                               | Change it in `.env` (see section 8).                                                             |
| Authenticator code rejected                                                            | Each code works once; wait about 30 seconds for the next one.                                    |
| Account locked after wrong passwords                                                   | Wait for the time shown, or reset with `docker compose down -v`.                                 |
| Git Bash mangles paths in `docker exec` / `docker cp`                                  | Prefix the command with `MSYS_NO_PATHCONV=1`.                                                    |
| An upload stays `pending`                                                              | ClamAV is still downloading signatures or is down: `docker compose ps clamav`, `logs clamav worker`. |
