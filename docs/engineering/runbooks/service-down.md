# Service down

**You notice:** Better Stack says `https://<api>/readyz` is down (or answers 503), `ApiDown`, `ApiErrorBudgetFastBurn`,
`DependencyDown`, GlitchTip shows a burst of new errors, customers cannot sign in.

## 1. Where does it fail? (5 minutes)

```bash
curl -sS -m 5 https://<api>/readyz; echo          # public: status only ("unavailable" hides the reason)
docker ps --format '{{.Names}} {{.Status}}' | sort  # is every role up? restarting? unhealthy?
ops /status                                         # the api's view of each dependency, with the error text
docker logs --since 15m "$API" 2>&1 | grep -E '"level":(50|60)' | tail -n 20
```

- `/readyz` `not_ready` with `migrations.status: error`: a new image started before its migrations ran. Run the
  migrate role (`docker run --rm ... <image> migrate`, or redeploy the migrate step) and the api becomes ready by itself.
- `checks.db` or `identity_db` `error`: the database or PgBouncer. Next section.
- The container restarts in a loop: `docker logs "$API" | tail -n 50`. A `ConfigError` names the missing or wrong
  variable (production refuses `localhost` addresses, `SESSION_COOKIE_SECURE=false`, `PAYMENT_PROVIDER=fake`).
- Everything is up but answers 5xx: GlitchTip (sorted by "last seen") and the logs by request id. Roll back to the
  previous image if the errors started with a deploy (migrations are expand-only, so the previous release runs on the
  new schema; ci.md section 7).

## 2. Database or PgBouncer

```bash
docker exec "$DB" pg_isready -h 127.0.0.1                    # PostgreSQL
docker exec <pgbouncer container> sh -c 'pg_isready -h 127.0.0.1 -p 6432'
psql_ -c "select count(*), state from pg_stat_activity group by state"
```

- PostgreSQL down: `docker logs "$DB" | tail -n 50`. "No space left on device" is
  [database-full-or-slow.md](database-full-or-slow.md). A crash restarts by itself (crash recovery from WAL); if the
  data directory is damaged, go to [backup-and-restore.md](backup-and-restore.md) section 3.
- PgBouncer refuses a role ("SASL authentication failed"): its `userlist.txt` lacks the role or the password changed;
  fix the file and `RELOAD` (`psql -h <pgbouncer> -p 6432 -U pgbouncer_admin pgbouncer -c RELOAD`).
- "too many clients" / pool waits: [database-full-or-slow.md](database-full-or-slow.md) section 2.

## 3. Storage (R2) or mail

`StorageUnavailable`: uploads and downloads fail with 503, the rest works. Check `ops /status` `checks.storage.error`
(AccessDenied = the key; a timeout = network or Cloudflare). Cloudflare's status page: <https://www.cloudflarestatus.com>.
Nothing to restore: the files stay in R2. Mail: [mail-not-sent.md](mail-not-sent.md).
Since 0.8.9 (unreleased) the bucket may be the one of the operator console: look at Settings > Storage first (is its key
readable?), then [move-files.md](move-files.md) section 10.

## 4. Escalate

Down for more than 30 minutes with no clear cause, or data may be damaged: post on the status page, then follow
[backup-and-restore.md](backup-and-restore.md) (RTO 4 hours). Tell customers who contacted support with the SR
reference.
