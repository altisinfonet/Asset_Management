# Runbooks

What to do when something breaks in the Cloud (M6-MON-02, AUDIT B.117). Each runbook is short: how you notice,
what to check first, how to fix, when to escalate. The alert rules ([alert-rules.yml](../monitoring/alert-rules.yml))
name the runbook in their `runbook` annotation. How the monitoring works: [monitoring.md](../monitoring.md).

| Runbook | Alerts that point here |
| --- | --- |
| [service-down.md](service-down.md) | Better Stack `/readyz` down, `ApiDown`, `ApiErrorBudget*`, `DependencyDown`, `StorageUnavailable` |
| [database-full-or-slow.md](database-full-or-slow.md) | `ApiLatencyP95*`, `DbConnectionsSaturated`, `DbPoolWaiting`, `DiskFillingUp`, `DiskAlmostFull` |
| [queue-backed-up.md](queue-backed-up.md) | `WorkerDown`, `SchedulerDown`, `WorkerNotProcessing`, `QueueBackedUp*`, `JobsFailing`, `OutboxDeadLettered` |
| [backup-failed.md](backup-failed.md) | `WalArchivingStalled`, `WalArchiveFailing`, `BackupTooOld`, `BackupRunFailed`, `LogicalDumpFailed`, `BackupMetricsMissing`, a missed Better Stack backup heartbeat |
| [coolify-shared-server-checklist.md](coolify-shared-server-checklist.md) | The founder's checklist for a small shared test server (section 17 of deploy-coolify.md, step by step, with placeholders) |
| [deploy-coolify.md](deploy-coolify.md) | Setting up the server (its size, Coolify, the database on the server with its backups, R2, DNS), deploys, rollback, restoring the database, the checks after a deploy, moving to a managed database later (ED-97) |
| [backup-and-restore.md](backup-and-restore.md) | Restoring the database (latest, a point in time, one organisation), the quarterly drill |
| [tenant-data-leak.md](tenant-data-leak.md) | A report or a sign that one organisation saw another's data (escalation) |
| [payment-webhooks-failing.md](payment-webhooks-failing.md) | `PaymentWebhooksFailing`, a customer paid but the plan did not change |
| [mail-not-sent.md](mail-not-sent.md) | `MailNotSent`, "I did not get the code / invitation / reset mail" |
| [request-log-retention.md](request-log-retention.md) | Setting up the server: how long request logs keep IP addresses (30 days, proposal); checking the daily record retention (0.8.5) |
| [organisation-lifecycle.md](organisation-lifecycle.md) | `OrganisationPurgeFailed`, `StorageCleanupBlocked`; cancelling an organisation, undo, its data after cancelling, legal hold, the storage clean-up |
| [move-files.md](move-files.md) | Moving the customers' files to another bucket or provider (R2 to S3) with `rclone`, before the operator switches the storage in the console; going back; a database restored from before the switch (ED-102; released in 0.8.9; its commands not yet run) |
| [sales-demo.md](sales-demo.md) | No alert: creating the sales demo organisation, resetting it, a new password, a reset that shows Failed, retiring it (ED-110) |

## Conventions used in the commands

The Cloud runs on one server (plan decision 35: Coolify, PostgreSQL on the server, backups and files in Cloudflare R2;
ED-97). Coolify names the containers `<service>-<resource id>-<time of the deploy>`; on a server shared with other projects
put our database resource's id behind `postgres-` below; find the real names with
`docker ps --format '{{.Names}}'` and set them once per shell:

```bash
DB=$(docker ps --format '{{.Names}}' | grep '^postgres-')   # PostgreSQL 18 with pgBackRest (deploy/coolify/database.yml)
API=<api container>            # the api role; WORKER=<worker container>; SCHED=<scheduler container>
psql_() { docker exec -i -u postgres "$DB" psql -d app -X "$@"; }    # superuser, on the server only
ops() { docker exec "$API" node -e "fetch('http://127.0.0.1:9464$1').then(r=>r.text()).then(console.log)"; }
```

- `ops /status` shows every dependency of the api in detail (database, sign-in database, jobs and the worker's last
  job, storage, mail, connections, database size, last WAL archived). It is on the internal ops port 9464, never
  published. `docker exec "$WORKER" node -e "fetch('http://127.0.0.1:9464/admin/jobs/dead-letter')..."` lists the
  dead-lettered jobs (ids only).
- The CLI runs in the scheduler container: `docker exec "$SCHED" node dist/cli/main.js <command>` (it has the owner,
  retention and storage settings; `--help` lists the commands).
- Logs: `docker logs --since 30m "$API" | grep -v '"level":30'` (pino JSON; level 40 warn, 50 error, 60 fatal). Every
  answer carries `X-Request-Id`; search the logs and GlitchTip for it.

## Severity and escalation

- **Critical** (pages the founder's phone): the service or sign-in is down, data at risk (backups, WAL archiving, disk
  almost full), payments not reaching us, a suspected leak between organisations. Acknowledge within 15 minutes.
- **Warning** (email): degraded but working. Look the same working day.
- **Status page** (Better Stack): post an incident for anything customers notice (sign-in, scanning, the app slow or
  down) within 30 minutes, update it at least hourly, and close it with one plain sentence on what happened.
- After every critical incident: a short note in `docs/AUDIT.md` section C (what, impact, cause, fix, what changes),
  within two working days.
