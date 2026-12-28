# The sales demo organisation

ED-110, AUDIT B.153. The operator's side is [guide 32](../../guides/32-sales-demo-organisation.md). There is no alert:
you come here to create the demo, to get a new password, or because a reset shows **Failed**.

**Tried on the live server on 2026-12-24:** created from the scheduler container, signed in with the password and with
Google (linked in Account > Security), `--new-password`, and a reset from the console ("Done", 377 records: 210 assets
plus the people, locations, loans and licences; accessories, stock and the stocktake are written but not counted).
"Sign in with Google" before linking answered "No account here uses this Google account" once: sign in with the
password first, then link Google.

## 1. Create it (once)

Coolify > our resource > **Terminal** > the **scheduler** container (it alone has the retention connection the reset
needs; in the api and worker containers the command stops with `... is required for this command`):

```bash
node dist/cli/main.js demo:sales-tenant --email you@example.com
```

Or from the server's own terminal, as in [README.md](README.md):

```bash
SCHED=$(docker ps --format '{{.Names}}' | grep scheduler)   # on a shared server: add our resource id to the pattern
docker exec "$SCHED" node dist/cli/main.js demo:sales-tenant --email you@example.com
```

- `--email` is needed the first time. Use an address you read: the demo sends mail only to it.
- The output is a JSON summary, then `sales-demo: created`, `owner:` and `password:`. The password is shown **once**;
  it is never logged or stored in clear. Put it in the password manager.
- Sign in at `https://app.axemtra.com` and turn on **two-step verification** (Account > Security) straight away: the
  login is an Administrator on the public internet.
- The slug is `sales-demo` (`--slug`, or `SALES_DEMO_TENANT_SLUG`).
- Refused, with nothing changed: a slug that belongs to any organisation not marked `sales_demo` (the App Review demo
  included), and an `--email` that another login of the demo already uses.

## 2. Reset it

- **The button:** operator console > Organisations > the demo's row menu > **Reset demo data**. The api checks and
  queues; the scheduler runs the job `sales_demo.reset`.
- **The command** (when the console cannot): the same as above with `--reset`. It prints `sales-demo: reset` and the
  counts, and writes no operator audit row. One reset runs at a time: if one is already running, the command (or the
  console's job) is refused with `A reset of this organisation is already running.` and changes nothing.

A reset takes the same data every time (210 assets). What it keeps is in guide 32 and ED-110. It does not restore the
Owner's own name, email, language, regional format or time zone: change those back by hand (Account > Preferences for the
language, format and time zone).

## 3. A new password, or another address

```bash
node dist/cli/main.js demo:sales-tenant --new-password
node dist/cli/main.js demo:sales-tenant --email new.address@example.com
```

`--new-password` prints a new password once, ends the Owner's sign-ins and stops push messages to those phones;
two-step verification stays. A different `--email` changes the one login (it does not add a second). With none of
`--new-password`, `--email` and `--reset` the command only checks and prints `sales-demo: checked`.

## 4. Failed: what it means and what to do

The wipe and the refill are two transactions (ED-110). The refill is tried 3 times; each failed try logs one warning in
the scheduler (`sales demo reset of sales-demo: refill attempt 1 of 3 failed: ...`). If all fail, the demo is **empty or
partly empty** until a reset succeeds: **press Reset demo data again** (or `--reset`).

| The console says | Look at |
| --- | --- |
| `The reset failed: <error class>. ...` | the scheduler's log (`sales demo reset`) around that time |
| `The reset did not finish (is the scheduler running?)...` (no result after 15 minutes) | is the scheduler up; [queue-backed-up.md](queue-backed-up.md) |
| `A reset is still waiting for the scheduler.` | a job is queued and never taken: start or fix the scheduler, it then runs by itself |
| `The status of the reset could not be read...` (5 status reads in a row failed; the console stops asking) | the api and its database; the reset itself may still be running in the scheduler |
| `The reset could not be queued...` (`503`) | the api's connection to the job queue; [database-full-or-slow.md](database-full-or-slow.md) |
| `The scheduler has no RETENTION_DATABASE_URL` (or `IDENTITY_DATABASE_URL`) | the scheduler's environment |
| `... has no Owner login of its own ...` | the organisation's settings were edited by hand: escalate, do not edit further |

Known limit: the job is queued as the last step before the request is committed (the queue cannot join that
transaction). If that commit fails, the reset still runs, and the operator audit log has a result without a request.

## 5. A meeting is about to start

Reset well before, then open the demo and look: nothing is reset automatically, so what you prepare stays.

## 6. Retire the demo

Operator console > Organisations > **Cancel organisation...** ([organisation-lifecycle.md](organisation-lifecycle.md)).
The daily purge deletes it after the retention window; until then **Undo cancel** works as for any organisation.
