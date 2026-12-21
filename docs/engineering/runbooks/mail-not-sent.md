# Mail not sent

**You notice:** `MailNotSent`; "I did not get the sign-in code / invitation / password reset"; Contact support
confirmations missing.

How mail works: a mail is stored encrypted in `app.mail_outbox` in the same transaction as what caused it, and the
worker's `mail.send` job renders and sends it over SMTP (the account of the operator console > Settings > Email when one
is switched on there, since 0.8.8, else `SMTP_URL`), then deletes the stored message. A failure is
retried with backoff (6 retries), then dead-lettered. Delivery is at least once.

## 1. Is the relay reachable?

```bash
ops /status | grep -o '"mail":{[^}]*}'        # SMTP greeting from the api (the worker uses the same SMTP_URL)
docker logs --since 1h "$WORKER" 2>&1 | grep 'mail.send' | grep -E '"level":(40|50)' | tail -n 10
psql_ -c "select status, count(*), min(created_at) from app.mail_outbox group by status"
```

- **Relay refuses** (`535` authentication, `550` sender not allowed): the SMTP credentials in `SMTP_URL` or the
  sender domain's verification at the mail provider (SPF, DKIM). Fix the variable and restart the worker, or, for the
  console's account, correct it in Settings > Email, test it and switch it on (no restart).
- **"set in the operator console but this process cannot read it"**: the worker has no `OPERATOR_DATABASE_URL`, or its
  master key is not the one that encrypted the password
  ([operator-console.md](../operator-console.md) section 7c). Quickest way back: Settings > Email > **Use the server's
  settings**.
- **"blocked address"**: the console's mail server resolves to a private address; a relay that really is on your network
  goes in `OUTBOUND_PRIVATE_ALLOWLIST`.
- **Timeouts:** the provider is down (its status page) or outbound port 587/465 is blocked on the server.
- **Sent by us but not received:** the relay accepted it (`status = sent` and the message deleted). Look in the mail
  provider's log for the recipient (bounces, spam). Ask the person to check spam; a corporate filter may hold it.

## 2. After the fix

Messages still in `app.mail_outbox` that are not `sent` are retried while their job retries. A dead-lettered
`mail.send` job (worker `/admin/jobs/dead-letter`) is not retried by itself; the person can ask again (a new code, a
new invitation from Settings > Users, Forgot password), which is simpler and safer than replaying an old link.

## 3. Escalate

Sign-in codes failing for everyone is a sign-in outage: post on the status page. People with an authenticator app or
recovery codes can still sign in; password resets and invitations wait for mail.
