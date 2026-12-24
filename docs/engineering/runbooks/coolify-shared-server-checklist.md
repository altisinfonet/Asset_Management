# Axemtra on a shared Coolify server: the checklist

A checklist for the founder, the short form of [deploy-coolify.md](deploy-coolify.md) section 17 (the full guide with
the reasons). Copy it to a local file outside git (`docs/COOLIFY-SETUP.md` is git-ignored for this), fill in the
placeholders there, and tick each box when it is done.

**Never write a password or a key in this file or in your copy.** Keep them in a password manager. Placeholders:
`COMMIT_ID` (the version to run), `DB_RESOURCE_ID` and `APP_RESOURCE_ID` (from Coolify), `SERVER_IP` (the server's
public address), `R2_ACCOUNT_ID` (Cloudflare > R2 > the account's S3 address).

## The rules on this server

Other live projects run here. Work only inside the project **Axemtra**.

- Never press: **Reboot**, **Patches**, **Docker cleanup**, **Switch Proxy**, or the Proxy's **Restart** and **Stop**.
- Keep other memory-hungry services stopped while Axemtra runs, if their owners agree.
- No real customer data during the test.

## Values we use

| Name | Value |
| --- | --- |
| Repository | `https://github.com/altisinfonet/Asset_Management` |
| Branch | `main` |
| Commit id (the version to run) | `COMMIT_ID` |
| R2 bucket | `axemtra` |
| Database resource id | `DB_RESOURCE_ID` (after step 3) |
| App resource id | `APP_RESOURCE_ID` (after step 6) |

## Step 1: preparation

### 1a. Free memory on the server

- [ ] Stop any service that is not needed (its project > the service > Stop). Then check in Coolify > **Terminal** > the
      server:

```bash
free -h
df -h /
```

"available" should be about 4.2 GB or more, and the disk should have 15 GB or more free.

### 1b. Cloudflare R2: the bucket

- [ ] R2 > Create bucket: `axemtra`. Public access stays **off**
- [ ] R2 > Manage API tokens > Create: **Object Read & Write**, only the bucket `axemtra`. Save the Access Key ID and the
      Secret Access Key in the password manager
- [ ] The bucket > Settings > **CORS policy**:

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

- [ ] The bucket > Settings > **Object lifecycle rules**: prefix `db-backups/logical/`, delete after **35 days**. Never leave
      the prefix empty: the rule would then delete the customers' files too

### 1c. Create the passwords

- [ ] In **Git Bash on your own computer**. It prints 8 lines; save them all in the password manager, with their names:

```bash
for r in APP_OWNER APP_USER APP_OPERATOR APP_IDENTITY APP_RETENTION POSTGRES_SUPERUSER; do echo "${r}_PASSWORD=$(openssl rand -hex 24)"; done
echo "MASTER_KEY=$(openssl rand -base64 32)"
echo "BACKUP_CIPHER_PASS=$(openssl rand -base64 48 | tr -d '\n')"
```

Keep a second copy of `MASTER_KEY` and `BACKUP_CIPHER_PASS` in another safe place. Without the first nobody can read the
encrypted data; without the second nobody can open the backups.

### 1d. Put the master key on the server

Do this **once**. Never do it again after the app has started: a different key makes the encrypted data unreadable.

- [ ] Coolify > **Terminal** > the server. Run these two lines:

```bash
install -d -m 0700 /data/assettracker
umask 077; cat > /data/assettracker/master_key
```

The second line waits for you. Paste **only the value** of `MASTER_KEY` (without `MASTER_KEY=`), press **Enter**, then
**Ctrl+D**. Then run:

```bash
chown 1000:1000 /data/assettracker/master_key; chmod 0400 /data/assettracker/master_key
ls -l /data/assettracker; wc -c /data/assettracker/master_key
```

The last line must say **45**. This check does not show the key.

### 1e. Save the five database passwords in Coolify

- [ ] Projects > **Axemtra** > production > **Shared Variables**. Add each one with its value from the password manager:

  - `APP_OWNER_PASSWORD`
  - `APP_USER_PASSWORD`
  - `APP_OPERATOR_PASSWORD`
  - `APP_IDENTITY_PASSWORD`
  - `APP_RETENTION_PASSWORD`

The database and the app both need them, so this way you enter them only once.

### 1f. Safety

- [ ] A strong Coolify password, and two-factor sign-in turned on. Open Coolify on its HTTPS address, not on port 8000
- [ ] A password that was ever shown on screen, in a chat or in a file: replaced (`openssl rand -hex 24`), the new value
      in the password manager and, if it is one of the five, in Shared Variables. Do this **before** step 4
- [ ] No password in any file of the project folder

### 1g. The web addresses

- [ ] Cloudflare > `axemtra.com` > DNS > Records > Add record. Three times, **DNS only** (grey cloud):

  | Type | Name | Address |
  | --- | --- | --- |
  | A | `@` | `SERVER_IP` |
  | A | `app` | `SERVER_IP` |
  | A | `docs` | `SERVER_IP` |

### 1h. The email service (can come later)

- [ ] Create the account, for example at Brevo, and add the domain `axemtra.com` there
- [ ] Add the DNS records it shows (SPF, DKIM, DMARC) in Cloudflare, **DNS only**, then let it check the domain
- [ ] Create an SMTP key and save it in the password manager. You enter it in step 9

## Step 2: the images on GitHub

- [ ] GitHub > the repository > **Actions** > **CI**: a release run (tag `v*`) or a **Run workflow** run on `main` is
      green, with the five **Publish** jobs
- [ ] GitHub > the `altisinfonet` profile > **Packages**: open `api`, `web`, `site`, `docs` and `postgres`. If one says
      **Private**: Package settings > Change visibility > **Public**

Do not deploy anything before both boxes are ticked.

## Step 3: create the database

- [ ] Projects > **Axemtra** > production > **Add Resource** > **Public Repository**
- [ ] Repository and branch: from the table above
- [ ] Build Pack: **Docker Compose**. Base Directory: `/`
- [ ] Docker Compose Location: `/deploy/coolify/small-server-database.yml`
- [ ] Every domain field stays **empty**
- [ ] Turn **off**: Connect to predefined network, Auto deploy, Preview deployments
- [ ] Environment Variables > Developer view: paste this and fill in the four empty lines

```text
POSTGRES_SUPERUSER_PASSWORD=
APP_OWNER_PASSWORD={{environment.APP_OWNER_PASSWORD}}
APP_USER_PASSWORD={{environment.APP_USER_PASSWORD}}
APP_OPERATOR_PASSWORD={{environment.APP_OPERATOR_PASSWORD}}
APP_IDENTITY_PASSWORD={{environment.APP_IDENTITY_PASSWORD}}
APP_RETENTION_PASSWORD={{environment.APP_RETENTION_PASSWORD}}
BACKUP_S3_ENDPOINT=R2_ACCOUNT_ID.r2.cloudflarestorage.com
BACKUP_S3_PORT=443
BACKUP_S3_REGION=auto
BACKUP_S3_BUCKET=axemtra
BACKUP_S3_KEY=
BACKUP_S3_KEY_SECRET=
BACKUP_CIPHER_PASS=
IMAGE_NAMESPACE=ghcr.io/altisinfonet/asset_management
DB_IMAGE_TAG=COMMIT_ID
```

- [ ] Save, then lock the four lines you filled in
- [ ] Write the resource id in the table above (the last part of the page's address, after `/application/`; NOT the one in its name)

## Step 4: start the database

Only after step 2.

- [ ] Press **Deploy**. The log must say "Pulling", not "Building". The container turns green in about a minute

## Step 5: start the backups

- [ ] Coolify > **Terminal** > the server. Run:

```bash
DB=$(docker ps --format '{{.Names}}' | grep '^postgres-DB_RESOURCE_ID')
echo "$DB"
docker exec "$DB" at-stanza-init
docker exec "$DB" at-backup
docker exec "$DB" pgbackrest info
```

`echo` must show exactly one name. The last command must say `status: ok`.

- [ ] The database resource > **Scheduled Tasks**: add three tasks, container `postgres`. Timeout of the two backups: 3600
      seconds. The times are UTC, like the server:

  | Name | Command | Frequency | In India |
  | --- | --- | --- | --- |
  | nightly-backup | `at-backup` | `0 21 * * *` | 02:30 |
  | midday-backup | `env LOGICAL_DUMP=off at-backup diff` | `0 9 * * *` | 14:30 |
  | backup-metrics | `at-backup-metrics` | `*/5 * * * *` | every 5 minutes |

## Step 6: create the app

Only after the three DNS records work.

- [ ] Projects > **Axemtra** > production > **Add Resource** > **Public Repository**, with the same repository and branch
- [ ] Build Pack: **Docker Compose**. Base Directory: `/`
- [ ] Docker Compose Location: `/deploy/coolify/small-server.yml`
- [ ] Every domain field stays **empty**
- [ ] Turn **off**: Connect to predefined network, Auto deploy, Preview deployments
- [ ] Container labels > Special characters: **Keep unescaped**. Otherwise every page answers "404"
- [ ] Environment Variables > Developer view: paste this and fill in the two empty lines

```text
APP_DOMAIN=app.axemtra.com
SITE_DOMAIN=axemtra.com
DOCS_DOMAIN=docs.axemtra.com
SUPPORT_EMAIL=support@axemtra.com
DATABASE_NETWORK=DB_RESOURCE_ID
POSTGRES_HOST=postgres
APP_OWNER_PASSWORD={{environment.APP_OWNER_PASSWORD}}
APP_USER_PASSWORD={{environment.APP_USER_PASSWORD}}
APP_OPERATOR_PASSWORD={{environment.APP_OPERATOR_PASSWORD}}
APP_IDENTITY_PASSWORD={{environment.APP_IDENTITY_PASSWORD}}
APP_RETENTION_PASSWORD={{environment.APP_RETENTION_PASSWORD}}
MASTER_KEY_FILE_PATH=/data/assettracker/master_key
S3_ENDPOINT=https://R2_ACCOUNT_ID.r2.cloudflarestorage.com
WEB_FILES_ORIGIN=https://R2_ACCOUNT_ID.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=axemtra
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
SMTP_URL=smtp://localhost:2525
MAIL_FROM=Axemtra <noreply@axemtra.com>
SIGNUP_ENABLED=false
SEARCH_NOINDEX=true
IMAGE_NAMESPACE=ghcr.io/altisinfonet/asset_management
IMAGE_TAG=COMMIT_ID
```

`SMTP_URL` above is only a placeholder: no mail is sent until the real account is entered (step 9).

- [ ] Save, then lock the two lines you filled in
- [ ] Write the resource id in the table at the top

## Step 7: start the app

- [ ] Press **Deploy**. Again "Pulling", not "Building". The first download is about 2 GB
- [ ] Every container turns green, except `migrate`: it stops with "exited (0)", and that is right
- [ ] Tell Claude: it checks all three addresses
- [ ] Open the other projects' pages once: they must work as before

## Step 8: the operator account

- [ ] Coolify > **Terminal** > the server, with the app resource id and your own email and name:

```bash
SCHED=$(docker ps --format '{{.Names}}' | grep '^scheduler-APP_RESOURCE_ID')
docker exec "$SCHED" node dist/cli/main.js operator:create --email YOUR_EMAIL --name "YOUR NAME"
```

It prints a one-time password and the two-step set-up. Do not share that output, also not as a screenshot.

- [ ] Sign in at `https://app.axemtra.com/operator`

## Step 9: finish

- [ ] Operator console > Settings > **Email**: enter the mail account, then send a test mail
- [ ] Operator console > Settings > **Branding**: upload the logo and the browser tab icon
- [ ] Create a test organisation, upload a photo, and see it become "clean"
- [ ] Invite the testers

## If something goes wrong

- **A step looks different or fails:** stop, and send Claude the message. Hide passwords in screenshots.
- **The server gets slow or short of memory:** stop the Axemtra **app** resource first, then the database resource. The data
  stays.
- **Never press Delete on the database resource.** Delete removes its data and makes a new database; Redeploy keeps it.
- **The backups fail with `[051] system-id ... do not match`** (a new database after a Delete). Only if the old backups
  are not needed: Servers → the server → Terminal, one line at a time:

  ```bash
  DB=$(docker ps --format '{{.Names}}' | grep '^postgres-DB_RESOURCE_ID')
  echo "$DB"
  docker exec -u postgres "$DB" pgbackrest stop
  docker exec -u postgres "$DB" pgbackrest stanza-delete --force
  docker exec -u postgres "$DB" pgbackrest start
  docker exec -u postgres "$DB" at-stanza-init
  docker exec -u postgres "$DB" at-backup
  docker exec -u postgres "$DB" pgbackrest info
  ```

  You should see: after `echo`, exactly one name starting with `postgres-DB_RESOURCE_ID`; `stop`,
  `stanza-delete` and `start` each end with `completed successfully`; `at-stanza-init` prints
  `stanza app ready: WAL archiving reaches the repository`; `at-backup` prints `done in …s`; `pgbackrest info` shows
  `status: ok` and one `full backup`. The full explanation: [backup-failed.md](backup-failed.md), section 1a.

## Before the first real customer

- [ ] A server of our own
- [ ] Two new R2 keys, one for files and one for backups. The old key deleted
- [ ] The repository private (tell Claude first)
- [ ] The newest database image (`DB_IMAGE_TAG`), with a backup first
- [ ] The lawyer's and the security test's results
