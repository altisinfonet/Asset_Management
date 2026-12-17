# Request logs and personal-data retention in the Cloud

The api, worker and scheduler write request logs as JSON lines to standard output (pino): time, method, URL (secrets
masked), status, **client IP address and the user agent**, request id, organisation id and user id. The application
keeps no log file of its own, so how long these logs live is set by the Cloud set-up (0.8.5, lawyer brief F-9,
[data-inventory.md](../../legal/data-inventory.md) section M). The proposal, to confirm with the lawyer: **at most 30
days** (if CERT-In's 180-day rule applies to us, the lawyer says so and this changes).

## What to configure when the server is set up

1. **Docker (Coolify) containers**: the `json-file` log driver with rotation, for example in `/etc/docker/daemon.json`
   (or the service's `logging:` block):

   ```json
   { "log-driver": "json-file", "log-opts": { "max-size": "50m", "max-file": "5" } }
   ```

   Size rotation alone has no time limit: check after a week that the oldest file is younger than 30 days at the
   traffic you have, and lower `max-size` or `max-file` if not.
2. **The reverse proxy** (Coolify's Traefik or Caddy): if its access log is switched on, rotate it at 30 days at most
   (or keep it off: the api logs every request already).
3. **A log service** (planned: Grafana Cloud): set its retention to 30 days or less before sending anything.
4. **Error tracking** (GlitchTip, when switched on): set the event retention to 30 days in its settings.

## The records the application deletes itself

Since 0.8.5 the daily partition job of the scheduler (and `cli retention:run`) also deletes, as the retention role,
ended sessions, the security log, the operator audit, notifications, Contact support messages and ended sign-ups after
the periods set by the `RETENTION_*` environment variables (the defaults are proposals,
[data-inventory.md](../../legal/data-inventory.md) section 4.1). Each batch is in the operator audit as
`operator.retention.records_purged`. To check it ran:

```bash
psql_ -c "select at, detail from identity.operator_audit
           where action = 'operator.retention.records_purged' order by at desc limit 20"
```

Nothing there for a few days on a busy server, or the scheduler's `maintenance.partition-rotate` job failing in the
dead-letter list: see [queue-backed-up.md](queue-backed-up.md). Running it by hand is safe (idempotent):
`docker exec "$SCHED" node dist/cli/main.js retention:run`.
