# Cancelling an organisation, its purge, the legal hold and the storage clean-up

**You use this when:** a customer leaves (cancel), changes their mind (undo), asks for their data after cancelling, a
lawyer asks to keep an organisation's data (legal hold); or `OrganisationPurgeFailed` / `StorageCleanupBlocked` fire.
The rules: [ED-94](../decisions.md). Commands: [README.md](README.md#conventions-used-in-the-commands).

## 1. Cancel an organisation

Operator console > Organisations > the row's Actions > **Cancel organisation...**. A reason is required (it goes to the
operator audit); "Days until deletion" is 30 to 365, empty = `ORGANISATION_CANCEL_RETENTION_DAYS` (30). Never fewer than
30: that is what the Privacy policy and Terms say, and the daily job does not purge an organisation earlier even if
its stored day says so.

What happens at once: the organisation is **suspended** (nobody can sign in, phone and API keys refused with
`403 tenant-inactive`, its jobs stop, except that expired export files are still deleted), its data is kept, and its Administrators get an email in their language with the
deletion day and how to ask for their data. The row shows "Cancelled: deleted on <day>". Reactivate is not offered
while cancelled.

Seven days before the deletion day the daily `tenant.lifecycle` job (scheduler) mails the last notice; the row's
`purge_notice_sent_at` is set (operator audit `operator.organisation.purge_notice`). The purge never runs before that
notice; if the scheduler was down and the notice goes out late, the deletion day moves to 7 days after it.

Cancel organisation also cancels its card subscription at the end of the period already paid (nothing more is charged;
a suspended organisation is not charged either, ED-111). On the deletion day the job first ends that subscription at
its provider now (its mandates cancelled; a Paddle or Stripe subscription cancelled there; if that fails the deletion
waits for the next day), then deletes everything of the organisation (`purgeTenant`: every row, every stored file,
its sign-ins, its directory row) and records `operator.organisation.purged` (subject `scheduler`) and a tombstone in
`identity.tenant_tombstone` (no name, no slug, no personal data; SHA-256 of the slug and the name, dates, counts).

**The payment records stay for 8 years** (founder 2026-12-30, ED-112, AUDIT B.163). The purge keeps the organisation's
invoices and credit notes, and its subscriptions, payments, refunds and webhook event ids **without the payer's
personal data** (name, email, mobile number and the creator's address cleared; the operator's refund note cleared;
amounts, tax, dates, status and the provider's ids stay). The billing details, saved payment methods and price notices
are deleted. A kept subscription is never charged again: it is ended, has no mandate and no next charge, and an
unfinished checkout is abandoned; a payment the provider reports after the purge (a debit already under way) is
refunded in full by the renewals job, never activated. The operator detail `kept` of `operator.organisation.purged`
gives the numbers kept. The daily retention job (partition job, or `cli retention:run`) deletes them, with the
invoice PDFs, 8 whole financial years after the year of each payment's last record. To look them up after the purge:

```bash
psql_ -c "select s.reference, s.status, p.kind, p.status, p.amount_total, p.currency, p.paid_at, p.provider_payment_id
            from identity.plan_subscription s join identity.billing_payment p on p.subscription_id = s.id
           where s.tenant_id = '<tenant id from the tombstone or the purge audit row>' order by p.created_at"
```

## 2. Undo cancel

Actions > **Undo cancel...** until the deletion has started. The organisation goes back to what it was before the
cancellation: active, or still suspended (then Reactivate as usual). Audited (`operator.organisation.cancel_undone`).
Its card subscription stays cancelled at the period end (ED-111): an Administrator chooses a plan again in Plan and
billing before it ends.
Once the status is `pending_deletion` the purge has started: nothing can be undone; restore from backup only if the
lawyer and the founder agree ([backup-and-restore.md](backup-and-restore.md), one organisation).

## 3. The customer asks for their data after cancelling

They cannot sign in, so they cannot use Settings > Data export. Before the deletion day:

1. Check the request comes from an Administrator of that organisation: the mail must come from an address the
   cancellation mail went to (an Administrator's login email). Never send an export to anyone else.
2. Export it on the server (the same archive as Settings > Data export):

   ```bash
   docker exec "$SCHED" node dist/cli/main.js tenant:export --slug <slug> --out /tmp/<slug>.zip
   docker cp "$SCHED":/tmp/<slug>.zip . && docker exec "$SCHED" rm /tmp/<slug>.zip
   ```

3. Send it through a link that expires (never as a mail attachment), then delete your copy.
4. If they need more time, move the deletion day: Undo cancel, then Cancel again with more days (the Administrators
   get a new mail with the new day).

## 4. Legal hold

Actions > **Legal hold...** (a reason is required). While on hold nothing of the organisation is deleted: the daily job
neither notifies nor purges it, `tenant:purge` refuses it, and the storage clean-up removes none of its files. The row
shows a "Legal hold" badge. **Lift legal hold...** when the lawyer says so; a cancelled organisation past its deletion
day then gets the last notice on the next daily run and is deleted 7 days later. Audited
(`operator.organisation.legal_hold`).

```bash
psql_ -c "select d.slug, l.cancelled_at, l.purge_after, l.purge_notice_at, l.legal_hold, l.legal_hold_reason
            from identity.tenant_lifecycle l join identity.tenant_directory d using (tenant_id)
           order by l.purge_after nulls last"
```

## 5. `OrganisationPurgeFailed`

`organisation_lifecycle_total{result="failed"}` grew: a last notice could not be mailed to anyone, or the notice or
purge of an organisation failed. The others of the same run are still handled.

```bash
docker logs --since 26h "$SCHED" 2>&1 | grep -E 'organisation lifecycle|organisation .*:' | tail -n 20
psql_ -c "select slug, status from identity.tenant_directory where status = 'pending_deletion'"
```

- **"the last notice could not be mailed"**: nothing was recorded and the next run tries again; fix mail first
  ([mail-not-sent.md](mail-not-sent.md)). The deletion waits for the notice.
- **A purge failed** (storage unreachable, a database error): the organisation stays `pending_deletion` (refused
  everywhere) and the next daily run purges it again. To run it now: `docker exec "$SCHED" node dist/cli/main.js
  tenant:purge --slug <slug> --confirm <slug>`.
- **"... still has a card subscription ... that can be charged"**: the subscription could not be ended at its
  provider (a Paddle or Stripe outage, or the provider was removed from the console). The scheduler's log names the
  subscription; the next run tries again. If the provider was removed, cancel the subscription on its dashboard, then
  mark it ended: `psql_ -c "update identity.plan_subscription set status = 'cancelled', ended_at = now() where
  reference = '<sub_...>'"` and `psql_ -c "update identity.payment_mandate set status = 'cancelled', cancelled_at =
  now() where subscription_id = (select id from identity.plan_subscription where reference = '<sub_...>')"`.
  `tenant:purge` from the command line refuses the same organisation with that message.
- `RETENTION_DATABASE_URL` missing on the scheduler: the job logs "organisation lifecycle skipped" and does nothing.

## 6. The storage clean-up (`STORAGE_CLEANUP_ENABLED`)

**Off by default.** Switch it on only after the Terms of Service state the rule (F-11). Then an organisation 12 months
continuously over its plan's file storage is warned 30 and 7 days before, a full data export is started, and on the day
its oldest files are removed down to the limit (never further; never files of open repairs, unfinished stocktakes or
imports, signatures of open check-outs, files uploaded in the last 30 days; never anything of an Enterprise or invoiced
plan, a legal hold, or a cancelled organisation). Each removed file is in the organisation's audit log
(`attachment.removed_over_storage`); the record stays with its name.

**`StorageCleanupBlocked`**: only files that are never removed are left and the organisation is still over. Nothing
more is removed; it is tried again daily. Look at the organisation's plan (Operator console > Plan...): raise the
storage, or talk to the customer (their open repairs or stocktakes hold the files).

```bash
docker logs --since 26h "$WORKER" 2>&1 | grep 'storage clean-up blocked' | tail -n 5
```

To stop a clean-up for one organisation: put it on legal hold, or raise its storage limit in Plan... (back under the
limit resets everything). To stop it everywhere: `STORAGE_CLEANUP_ENABLED=false` and restart the worker.
