# Operator console Storage settings: Implementation Plan

> **For agentic workers:** implement task by task, test first, one or more commits per task. Steps use checkboxes.

**Goal:** a Storage tab in the operator console's Settings: enter, test and switch on a Cloudflare R2 or Amazon S3 bucket
without a restart; a switch that would lose customers' files is refused.

**Architecture:** a fourth row `storage` in `identity.service_setting`, with the draft/test/switch flow of Email.
`ServiceSettings` says which account is in force; one `ServiceStorageAdapter` behind `STORAGE_ADAPTER` follows it. The web
server reads the allowed storage origins from the api for its CSP.

**Tech stack:** as is (NestJS, Prisma raw SQL, `@aws-sdk/client-s3`, Next.js static export). **No new package.**

**Spec:** [2026-12-21-operator-storage-settings-design.md](../specs/2026-12-21-operator-storage-settings-design.md)

## Global constraints

- Everything of step 1 holds: authenticator code and `If-Match` on every change, audit with field names only, secrets sealed
  and bound to their place, last 4 characters shown, nothing secret in answers, logs or errors.
- Migration `1020_storage_setting.sql`, expand-only. No new table, no new grant.
- The address is built by the server, never typed: R2 `https://<account>.r2.cloudflarestorage.com` (EU:
  `https://<account>.eu.r2.cloudflarestorage.com`), path style, region `auto`; S3 `https://<bucket>.s3.<region>.amazonaws.com`
  (virtual host; bucket names with a dot are refused).
- An unreadable console account never falls back to the server's bucket. The process still starts.
- Contract first: `gen.mjs`, then the generators. Six languages, axe, light and dark, 360 px.
- The database backups' settings are never read or shown.

## Review focus

1. One organisation with many files and others with few: the sample must reach every organisation, not only first files.
2. A file deleted in the old storage while the check runs is not "missing".
3. The console page was opened before the draft was saved, so its own CSP blocks the browser test (Task 5).
4. A download that is streaming while the switch happens finishes; its client is not destroyed under it.
5. The key of the account in force is lost (master key changed): the same bucket can be entered again and switched on.

---

### Task 1: The setting and what is in force

**Files:** create `apps/api/migrations/1020_storage_setting.sql`, `apps/api/src/service-settings/storage-account.ts` (+ test);
modify `service-settings/{model,service-settings,index}.ts` (+ test), `config/env.ts`.

**Produces:**

```ts
type StorageSettings =
  | { provider: 'r2'; bucket: string; access_key_id: string; account_id: string; jurisdiction: 'default' | 'eu' }
  | { provider: 's3'; bucket: string; access_key_id: string; region: string };
interface StorageAccount { settings: StorageSettings; secretAccessKey: string; fingerprint: string }
function storageAddress(s: StorageSettings, config): { endpoint?: string; origin: string; region: string; forcePathStyle: boolean };
function sameBucket(a: StoragePlace, b: StoragePlace): boolean; // endpoint + bucket; the server's own storage included
// ServiceSettings
storageAccount(): Promise<StorageAccount | 'server'>; // throws SettingsUnreadableError
get fileOrigins(): string[];                          // server's, in force, saved draft; no duplicates
```

- [ ] Migration: allow `storage` in both checks (section, drafts), insert the row, add `draft_test_steps jsonb`.
- [ ] Test-only variables `STORAGE_R2_ENDPOINT_BASE`, `STORAGE_S3_ENDPOINT_BASE` (path style), refused in production like
      `GOOGLE_OIDC_ENDPOINT_BASE`. They let the tests stand two MinIO servers in for the providers.
- [ ] Unit tests: each address; dots, upper case and slashes refused in every field; `sameBucket` for the server's
      `S3_ENDPOINT` with and without a trailing slash; unreadable secret throws; the draft's origin is listed once saved;
      settings switched on but no operator connection: throws, never `'server'`.

### Task 2: One storage that follows the setting

**Files:** create `apps/api/src/platform/service-storage.ts` (+ test); modify `platform/ports.module.ts`,
`jobs/jobs.module.ts`, `organisation-lifecycle/organisation-lifecycle.module.ts`, `cli/main.ts`, `storage/boundaries.test.ts`.

**Consumes:** `storageAccount()`. **Produces:** `class ServiceStorageAdapter implements StorageAdapter` (constructor:
settings, the server's adapter, config).

- [ ] Unit tests: each call goes to the account in force; a new fingerprint makes a new client; the replaced client is
      closed 15 minutes later, not at once (Review focus 4); unreadable: every method rejects, the server's adapter is not
      called; `driver` follows the account.
- [ ] Every direct `createStorageAdapter(config)` caller uses it: the two erasure jobs, the lifecycle purge, and the CLI's
      purge, erase, review tenant and export. `boundaries.test.ts` fails on any other caller.

### Task 3: Testing a bucket

**Files:** create `apps/api/src/operator/storage-check.ts` (+ test); modify `storage/s3-storage.ts` (listing).

**Produces:**

```ts
checkServer(target): Promise<StepResult>;            // write, read back, compare, delete
checkFiles(from, to, limit = 200): Promise<{ checked: number; missing: number }>;
plainStorageError(err): string;                      // wrong key, no such bucket, wrong region, not allowed, unreachable
```

- [ ] Test files use a reserved owner id next to `BILLING_DOCUMENTS_OWNER` in the normal key scheme; always deleted, also
      after a failure; never counted by `checkFiles`.
- [ ] `checkFiles`: with at most 200 files, all of them. Otherwise first one file of every organisation folder (up to 200),
      then random organisation, random year, the file after a random UUID, until 200 distinct ones. Same size required. A
      file missing in the new storage counts only if it is still in the old one (Review focus 1 and 2). 10 at a time.
- [ ] Tests on MinIO: 1 big and 5 small organisations, one small one missing: found; wrong key, missing bucket, wrong
      region: different messages, none containing the key.

### Task 4: The operator's API

**Files:** `gen.mjs` and generated files; `operator/operator-settings.{controller,schemas,service}.ts` (put storage in its own
`operator-storage-settings.service.ts`), `operator-actions.ts`, `public-settings.controller.ts`; e2e
`apps/api/test/operator/operator-storage-settings.e2e.test.ts`.

| Operation | What it does |
|---|---|
| `GET /v1/operator/settings/storage` | in use (server or console), draft with step results, `can_switch_on`, `cors_rule` |
| `PUT …/storage` | saves the draft; the secret is asked again when any other field changes |
| `POST …/storage/test` | step 1, and step 3 when the bucket differs; answers signed links for step 2 |
| `POST …/storage/test/browser` | the browser's result; the server confirms the uploaded file itself, then deletes it |
| `POST …/storage/switch-on` | all steps passed on this draft within 1 hour; repeats step 3; then in force |
| `POST …/storage/use-server` | back to Coolify's storage; step 3 in that direction when the bucket differs |

`GET /v1/public/settings` gains `file_origins`.

- [ ] e2e with two MinIO servers: the whole switch, with a photo readable before and after and an upload landing in the new
      bucket; one missing file refuses test and switch, "12 of 200 checked files are missing in the new storage."; a file
      deleted from the new bucket after the test refuses the switch; a test older than 1 hour; a failed browser step; going
      back; the lost key (Review focus 5); a server on local disk answers read-only and refuses changes; the secret in no
      answer, audit entry or log.

### Task 5: The web server's policy and the page

**Files:** `apps/web/scripts/serve-static.mjs` (+ test), `apps/web/src/app/operator/settings/storage-tab.tsx`,
`settings-screen.tsx`, `lib/operator/settings.ts`, `mocks/operator-settings.ts`, messages in six languages;
`apps/web/e2e/operator-storage.spec.ts`.

- [ ] `serve-static.mjs`: with `--proxy`, read `file_origins` from the api at the start and every 20 seconds, 5 s timeout;
      always keep `WEB_FILES_ORIGIN`; accept only plain `https:` origins (`http://localhost` outside production); on
      failure keep the last list. Test: before, during, after a switch; api down; a hostile value (`https://x; script-src *`)
      is dropped.
- [ ] The tab: the fields, the three steps with their results, the CORS rule with a copy button, one line on privacy when the
      provider changes, one line that the database backups stay in the old bucket.
- [ ] The browser step (Review focus 3): the page asks for its own headers until the policy names the new origin (at most
      2 minutes, "Getting ready…"), reloads, then runs the step by itself. No policy header (development): run at once.
- [ ] Browser tests: the whole flow, a failed CORS step, missing files, read-only; axe in light and dark, 360 px. One test
      against the real static server that a page opened before the save can finish the test.

### Task 6: Documents

- [ ] Decision ED-102; AUDIT B.140; runbook `docs/engineering/runbooks/move-files.md` with exact `rclone` commands (tried on two
      MinIO servers), including the check for deleted files that came back, S3 bucket policy, versions expiring after 35
      days, and "do not delete the old bucket: the database backups are there"; restoring a database from before the switch.
- [ ] operator-console.md 7d, deploy-coolify.md 6, developer guide, database-roles, VERSION, STATUS, FEATURES, both
      changelogs, FOUNDER-TODO (checks with real accounts), LEARN lesson 20, data inventory, sub-processors, lawyer's brief.
