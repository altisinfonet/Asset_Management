# Suspected data leak between organisations

**You notice:** a customer reports seeing an asset, person, file, mail or notification of another organisation; an
isolation test fails on `main`; GlitchTip or the logs show a row of one organisation in a request of another.

This is the most serious incident the product can have. **Treat every report as real until it is disproved.** It is
always critical and always escalated to the founder at once, whatever the hour.

## 1. First hour: contain and keep evidence

1. **Write down** who reported it, when, what they saw (screenshots), the time, their organisation and user, and the
   other organisation's data if they can name it. Do not ask them to look again.
2. **Keep the evidence:** copy the logs before they rotate:
   `docker logs --since 48h "$API" > /root/incident-$(date +%F)-api.log` (and the worker). Note the request ids
   (`X-Request-Id`). Do not restart containers before the logs are saved.
3. **Contain:** if the path is known (a route, an export, a notification, a webhook), switch it off: suspend the
   affected organisations in the operator console if needed (sign-in and requests refused, nothing deleted), pause
   the webhooks, or roll back to the previous release if it started with a deploy.
4. **Tell the founder** (phone call, not only a message) with the facts above.

## 2. Investigate

- Every tenant table has FORCE row-level security, and each request runs in a transaction that sets `app.tenant_id`
  (ADR 0001; [database-roles.md](../database-roles.md)). Find the request id in the logs: its `tenant_id` and route.
- Check the roles have not drifted (no `BYPASSRLS`, no new grants):
  `docker exec "$SCHED" node dist/cli/main.js schema:lint` (schema lint and role audit; exit 1 on any violation).
- Was it data at all? A name that exists in both organisations, a cached page in a shared browser, a forwarded mail,
  or an operator's support session (the operator audit log lists every request of one) are the usual false alarms.
- Run the isolation suite against a copy: restore the time of the incident to a side server
  ([backup-and-restore.md](backup-and-restore.md) section 5) and reproduce the request there, never on production data
  in place.
- The audit log of each organisation (Settings > Audit log, or the operator's view) shows who read or exported what.

## 3. Notify (India DPDP Act; contracts)

We act for each customer organisation as its processor. If personal data of one organisation reached another, the
affected organisation must be told **without delay** so it can meet its own duties to the Data Protection Board and to
the people concerned; the DPA (F-11, lawyer) sets the exact hours. The founder decides and sends the notice; it states
what happened, which data, when, what we did, and a contact. Keep a copy with the incident notes.

## 4. Afterwards

A test that fails before the fix (the isolation suites in `apps/api/test/isolation`), the fix, an AUDIT entry, and a
check of the same pattern elsewhere. Close the incident only when the founder agrees.
