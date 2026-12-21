# Moving the customers' files to another bucket

Unreleased, in 0.8.9 (ED-102, AUDIT B.140). For a developer with access to the server. The operator's side is
[operator-console.md](../operator-console.md) section 7d.

> **These `rclone` commands have not been run yet.** They are written from rclone's documentation; rclone was not
> available where this was built. Before the real move, go through the whole page once with two **test** buckets, and run
> every `copy`, `sync` and `delete` with `--dry-run` first. Correct this page with what you find.

**When you need this:** the bucket or the provider changes (Cloudflare R2 to Amazon S3, or a new bucket). **When you do
not:** a new key for the same bucket. That is only the console: enter it, test, switch on, then delete the old key.

**What stays where it is.** The app never copies or deletes files between buckets. **Never delete the old bucket: the
database backups are in it** (`db-backups/`, with a key of their own in the database's settings). They stay there until
they are moved in a separate piece of work ([backup-and-restore.md](backup-and-restore.md) section 2).

## 1. Before you start

- **The price.** S3 charges for every download to the internet; R2 does not. Compare storage, requests and downloads with
  the real numbers of the bucket first.
- **Privacy.** With another provider, another company processes customers' data. Before the switch: the list of
  sub-processors ([subprocessors.md](../../legal/subprocessors.md)), the privacy policy, and the notice the customer
  contract promises.
- **A quiet hour** for sections 4 and 5. Customers keep working; an upload started in the minutes around the switch can
  fail and has to be repeated.
- Tell nobody to clean up at the same time: no `tenant:purge`, no `person:erase` between sections 4 and 6.

## 2. The new bucket

Private, empty, only for this product. Then a key, the CORS rule, and the draft in the console.

**Cloudflare R2:** create the bucket; R2 > Manage API tokens > **Object Read & Write**, this bucket only.

**Amazon S3:**

1. Create the bucket in the region the customers need (Mumbai: `ap-south-1`). No dot in the name. **Block all public
   access: on.** ACLs disabled (the default). Default encryption on.
2. An IAM user for the app only, no console sign-in, with this policy (replace `BUCKET`):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET" },
       {
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::BUCKET/tenants/*"
       }
     ]
   }
   ```

   `s3:ListBucket` has **no** condition on the prefix on purpose: without it S3 answers "not allowed" instead of "not
   found" for a missing file, and the console's test fails. Create an access key for the user.
3. **Versioning** (S3 can keep old versions, R2 cannot): it protects against a mistake, but a deleted file then stays as
   an old version. If you switch it on, add a lifecycle rule for the whole bucket: **noncurrent versions expire after 35
   days**, and expired delete markers are removed. Without the rule, deleted personal data stays for good.

**The CORS rule**, at both providers: the console shows it, ready to paste (S3: bucket > Permissions > CORS; R2: bucket >
Settings > CORS). It is the rule of [deploy-coolify.md](deploy-coolify.md) section 6.

**The draft:** console > Settings > Storage: enter the account, **Save account**. Nothing changes for customers. Saving it
now, before the copy, is useful: pages opened from now on may already talk to the new address, so they keep working
through the switch. You can press **Test the account** too: steps 1 and 2 must pass, step 3 says files are missing.

## 3. rclone, and the long copy

On the server (`apt install rclone`), so the files do not pass your own computer. Make a **second, read-only key** for the
old bucket (R2: Object Read only): then no typing mistake can change it.

`rclone config file` shows where the file goes; `chmod 600` it, and delete it at the end.

```ini
[old]
type = s3
provider = Cloudflare
endpoint = https://<account id>.r2.cloudflarestorage.com
access_key_id = <the read-only key>
secret_access_key = <...>
no_check_bucket = true

[new]
type = s3
provider = AWS
region = ap-south-1
access_key_id = <the key of section 2>
secret_access_key = <...>
no_check_bucket = true
```

```bash
export LC_ALL=C                       # sort and comm must agree on the order
OLD=old:axemtra/tenants               # only tenants/, never the whole bucket
NEW=new:BUCKET/tenants
TESTS='--exclude=/00000000-0000-4000-8000-00000000b112/**'     # the folder of the console's own test files

rclone size "$OLD"                    # how much there is
rclone copy "$OLD" "$NEW" "$TESTS" --checksum --metadata --transfers 16 --checkers 32 --progress --dry-run
rclone copy "$OLD" "$NEW" "$TESTS" --checksum --metadata --transfers 16 --checkers 32 --progress
```

Customers keep working while this runs; it may take hours. Run it again as often as you like: it copies only what is new.

## 4. The quiet time: make both the same

`sync` also **deletes** in the new bucket what was deleted in the old one meanwhile. Read the direction twice: old first,
new second.

```bash
rclone sync "$OLD" "$NEW" "$TESTS" --checksum --metadata --transfers 16 --checkers 32 --dry-run
rclone sync "$OLD" "$NEW" "$TESTS" --checksum --metadata --transfers 16 --checkers 32

rclone check "$OLD" "$NEW" "$TESTS"   # must end with: 0 differences found
rclone lsf -R --files-only "$NEW" "$TESTS" | sort > before.txt      # what both have now; section 6 needs it
```

`check` compares size and checksum. A file uploaded or deleted in this minute shows as a difference: run `sync` and
`check` again. If it says that some hashes could not be checked, add `--download` for a full comparison.

**This check is the proof that the copy is complete.** The console's test looks at no more than 200 files.

## 5. Switch

At once, in the console: **Test the account** (all three steps pass), **Switch on** with your authenticator code. Every
process uses the new bucket within about a minute.

## 6. The files of the last minutes

Wait two minutes, then compare the old bucket with the list of section 4:

```bash
rclone lsf -R --files-only "$OLD" "$TESTS" | sort > after.txt
comm -13 before.txt after.txt > late.txt          # uploaded to the old bucket after the list
comm -23 before.txt after.txt > deleted.txt       # deleted from the old bucket after the list
wc -l late.txt deleted.txt

rclone copy "$OLD" "$NEW" --files-from-raw late.txt --metadata --dry-run
rclone copy "$OLD" "$NEW" --files-from-raw late.txt --metadata

# personal data somebody deleted in those minutes is still in the new bucket: remove it there
test -s deleted.txt && rclone delete "$NEW" --files-from-raw deleted.txt --dry-run
test -s deleted.txt && rclone delete "$NEW" --files-from-raw deleted.txt
```

Never run `rclone sync` or a plain `rclone copy` of everything after the switch: `sync` would delete the new uploads, and
`copy` would bring back files that customers deleted since. The lists avoid both. An upload link is valid for 10 minutes:
do the first four lines once more after 15 minutes; a file that arrived that late was refused by the app, and the person
uploaded it again.

**Check by hand:** open a photo that was there before, upload a new one, download an invoice, export a list. Look at the
**Audit log** of the console: "Switched the storage account on".

## 7. Afterwards

1. **Today:** delete the read-only key, `rclone.conf` and the lists.
2. **Set the new bucket in Coolify too** once you are sure (a few days): `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`,
   `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `WEB_FILES_ORIGIN`, then Redeploy. For S3:
   `S3_ENDPOINT=https://s3.ap-south-1.amazonaws.com`, `S3_REGION=ap-south-1`, `S3_FORCE_PATH_STYLE=false`,
   `WEB_FILES_ORIGIN=https://BUCKET.s3.ap-south-1.amazonaws.com`. **Use the server's storage** then leads to the new
   bucket as well. Do not touch the variables of the **database** resource: its backups stay where they are.
3. **Keep the old files for 35 days.** The database backups go back 35 days, and a database restored from before the
   switch points to the old bucket.
4. **After 35 days,** delete only `tenants/` in the old bucket: they are personal data we no longer need there. It needs
   a key that may write to the old bucket.

   ```bash
   rclone delete old:axemtra/tenants --dry-run | head
   rclone delete old:axemtra/tenants          # tenants, never the bucket: db-backups/ stays
   ```

## 8. Going back

Press **Use the server's storage** (while Coolify still has the old bucket). The server first looks whether the files are
there: files added since the switch must be copied back first. Do sections 3 to 6 in the other direction (`OLD` is then
the new bucket, and the old bucket needs a key that may write), and press the button instead of section 5.

## 9. After restoring a database from before the switch

The restored database does not know about the switch: it uses the storage of that day, and its files are the ones of the
**old** bucket. Files uploaded since the switch are only in the new one (and have no record in the restored database).

- **Coolify already has the new bucket** (section 7 step 2) and the storage of that day was the server's: nothing to do.
- **Else**, before customers come back: console > Settings > Storage, enter the new account, save, test. If step 3 says
  that files are missing, they were deleted since the switch, and the restored records point to them again. Copy them
  from the old bucket: `rclone copy "$OLD" "$NEW" "$TESTS" --ignore-existing --metadata`, then test and switch on.
- Deletions made after the restored moment (a person erased, an organisation purged) have to be repeated in any case,
  now also in the files ([backup-and-restore.md](backup-and-restore.md)).

## 10. When files stop working

| What you see | What to do |
| --- | --- |
| Storage tab: "The stored secret key can no longer be read" | The master key is another one. Enter the same account again with its secret key, save, test, switch on. Until then file actions answer 503 and background jobs try again: the app never uses the server's bucket instead, because files would be in two places |
| The key was deleted or replaced at the provider | Make a new key for the **same** bucket and enter it in the console; there are no files to compare |
| Photos blocked in one browser only | A page keeps the security policy it was opened with: reload it |
| Photos blocked for everybody | The web server asks the api for the allowed addresses every 20 seconds; look for `files origins` in the web container's log |
| A command answers "refused, nothing was done: this command cannot tell which file storage is in use" | Run it in the scheduler container: it has `OPERATOR_DATABASE_URL` and the master key |
