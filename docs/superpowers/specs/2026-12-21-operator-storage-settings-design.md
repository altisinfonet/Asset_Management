# Operator console: Settings, step 2: Storage (keys only)

Status: **approved by the founder on 2026-12-21**. Founder's choice 2026-12-21: option C, "keys only": the console stores and
switches the storage account; a developer copies the files. Builds on step 1
([design](2026-12-21-operator-settings-design.md), ED-101). Target: the release after 0.8.8.

## Why

The client uses Cloudflare R2 now and may want Amazon S3 later. They want to enter and replace the storage keys in the
operator console, without access to the server.

## Goals

- A fourth tab, **Storage**, in the console's Settings: Cloudflare R2 or Amazon S3, one bucket.
- Replace a key of the same bucket without a developer.
- Switch to another bucket or provider in about a minute, without a restart, once a developer has copied the files.
- A switch that would make customers' files disappear is refused.

## Not in this step

- The app does not copy or delete files between storages. No progress bar, no reading from the old storage when a file is
  missing in the new one.
- The database backups do not move: they have their own key in the database's settings and stay in the old bucket. **The old
  bucket must therefore not be deleted** until the backups were moved too (runbook).
- No other S3-compatible provider, and no free-text server address.

## Behaviour

**The account.** Provider, bucket, access key id, secret key, and: for R2 the account id and the jurisdiction (default or
EU); for S3 the region (Mumbai, `ap-south-1`, preselected). The server builds the address from these, so nobody can point
the app, or the browser's security policy, at another host. The rules of step 1 apply: the authenticator code for every
change, `If-Match`, the audit log with field names only, the secret encrypted and shown by its last 4 characters.

**Draft, test, switch on**, as for Email. The test runs on the saved draft and shows a result per step:

1. The server writes, reads and deletes a small test file under `tenants/`, in a folder no organisation uses.
2. The operator's browser uploads and downloads a test file with signed links. This is the only way to prove the bucket's
   CORS rule. If it fails, the page shows the rule to paste at the provider.
3. Only when the bucket is not the one in use: **the files are there**. The server picks up to 200 files spread over the
   storage in use and looks for each in the new one, with the same size. One missing file fails the test: "12 of 200
   checked files are missing in the new storage."

Switch on needs a passed test of the unchanged draft, at most 1 hour old. Step 3 runs again at the switch. There is no
"switch anyway". The check is a safety net, not proof: the proof is the developer's full comparison (below).

**Use the server's settings** goes back to the storage in Coolify. If that is another bucket, step 3 must pass in that
direction too: files added since the switch have to be copied back first.

**When the account cannot be read** (database down at start, wrong master key), file actions fail with a clear message and
background jobs try again. The app never falls back to the server's bucket: files would be split over two places.

**A server that stores files on its own disk** (development) shows the tab read-only.

## The browser's security policy

The web server allows only the storage address given at its start (`WEB_FILES_ORIGIN`), so photos and uploads would be
blocked after a switch. It will ask the api which storage addresses are allowed and refresh that every minute: the
server's, the one in use, and the draft's **from the moment it is saved**. A page keeps the policy it was opened with, so
pages opened after the draft was saved work through the switch; one opened before needs a reload. If the api does not
answer, the last known addresses stay.

## Moving the files (developer, runbook)

With `rclone`, only the folder `tenants/`, while customers keep working:

1. Create the bucket (private), a key for it, and the CORS rule. Save the draft in the console.
2. `rclone copy` old to new: the long part.
3. At a quiet time: `rclone sync` old to new (takes over the last additions **and deletions**), then `rclone check`: no
   differences.
4. In the console: test, switch on.
5. At once, `rclone copy` once more, only files added in the last hour.
6. Open a photo, upload one, download an invoice.

An upload started in the minutes around the switch can fail and has to be repeated. A file deleted between steps 3 and 5
can come back in the new bucket; the runbook has a check for this, because it can be personal data.

**Keep the old files for 35 days**, then delete only `tenants/` there. Our database backups go back 35 days, and a database
restored from before the switch points at the old storage again.

## Amazon S3 specifics (runbook)

Block Public Access on. A key limited to this bucket: list, read, write and delete under `tenants/`. S3 charges for
downloads and R2 does not, so the client compares the prices first. S3 can keep old versions of files, which R2 cannot; if
that is switched on, old versions must expire (proposal: 35 days, like the backups), or deleted personal data stays.

## Privacy

Amazon becomes a company that processes customers' data. Before the switch: the sub-processor list, the privacy policy and
the notice the customer contract promises. The Storage tab says this in one line when the provider changes.

## Approaches considered

- **A. Copy, check and switch inside the app** (recommended by Claude): no developer, no gap; the most work.
- **B. Switch at once, keep both storages**: quick; both providers must be kept for good.
- **C. Keys only** (chosen by the founder): the least work. The trade-off: a move between buckets needs a developer and a
  quiet hour. A can be added later on top of the same tab and test.

## Claude's calls, for the founder to correct

- The switch is refused when files are missing (not part of C as first described; it prevents the worst mistake).
- The allowed storage address in the browser's policy follows the console.
- 200 files checked, a test valid for 1 hour, old files kept for 35 days.

## Left to the builder

Migration and API shape, how the storage adapter follows the setting, wording. Constraints: **every** user of the storage
follows it, including the scheduler's clean-up jobs and the command line, which build their own adapter today; the contract
workflow; the role audit; six languages; accessibility; no new package.

Tests must cover: two separate S3-compatible servers (MinIO) with a real switch; a missing file refuses it; a wrong key, a
missing bucket and a missing CORS rule each give their own message; the web server's policy before, during and after; an
unreadable account never uses the server's bucket. Real R2 and S3 accounts are checked by hand before the client uses it.
