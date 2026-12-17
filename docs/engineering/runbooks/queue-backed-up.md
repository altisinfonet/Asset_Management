# Queue backed up

**You notice:** `WorkerDown`, `WorkerNotProcessing`, `QueueBackedUp`, `JobsFailing`, `OutboxDeadLettered`; mails,
label PDFs, exports, imports, webhooks or notifications arrive late or not at all.

Background jobs run on pg-boss in the database (schema `pgboss`). The **worker** runs them, the **scheduler** queues the
timed ones (a heartbeat per organisation every minute, the daily jobs) and the **outbox relay** in the worker turns
domain events into notifications, mails and webhooks.

## 1. Look

```bash
docker ps --format '{{.Names}} {{.Status}}' | grep -E 'worker|scheduler'
ops /status        # "queues": ready, oldest_ready_seconds, failed_last_hour per queue; "worker_last_job_seconds"
docker logs --since 30m "$WORKER" 2>&1 | grep -E '"level":(50|60)' | tail -n 20
```

- **Worker down or unhealthy** (`/healthz` fails after three missed heartbeats): restart it
  (`docker restart "$WORKER"`). It stops gracefully on SIGTERM and finishes running jobs; jobs it held are retried.
- **Worker up but `worker_last_job_seconds` keeps growing:** it cannot reach the database through PgBouncer (its
  `/readyz`: `docker exec "$WORKER" node -e "fetch('http://127.0.0.1:9464/readyz').then(r=>r.text()).then(console.log)"`)
  or every job hits the same error (the logs).
- **One queue slow, others fine:** a big job of one organisation (an import, a data export, a label sheet). Jobs of one
  organisation run a few at a time (`JOBS_TENANT_CONCURRENCY`), so others are not starved; wait for it, or add a
  worker replica (the same image, `worker` role) if many organisations queue at once.
- **Scheduler down:** the heartbeats stop (so `WorkerNotProcessing` follows) and the daily jobs (renewals, reminders,
  retention, the contract check) do not start. Restart it; the daily jobs are singletons and catch up on the next run.

## 2. Failed and dead-lettered jobs

```bash
docker exec "$WORKER" node -e "fetch('http://127.0.0.1:9464/admin/jobs/dead-letter?limit=50').then(r=>r.text()).then(console.log)"
psql_ -c "select name, state, count(*) from pgboss.job where state in ('failed','retry') group by 1,2"
```

Payloads are ids only (tenant id, row id). The reason is in the worker log and in GlitchTip (tag `queue`). Fix the
cause first; a failed job is not run again by itself. What to do per queue:

- `mail.send`: [mail-not-sent.md](mail-not-sent.md).
- `webhook.deliver`: the customer's endpoint fails; their delivery log (Settings > Webhooks) shows it and Replay sends
  again. An endpoint that keeps failing is paused by itself with a notification.
- `data_export.run`, `export.run`, `label.render`, `import.*`, `snipeit.step`: the person sees "failed" with a sentence and can start again.
- Anything else: tell the founder with the queue, the error and the job ids.

## 3. Escalate

More than an hour of backlog on `mail.send` or `billing.*`, or the worker cannot start: post on the status page
("emails and notifications are delayed").
