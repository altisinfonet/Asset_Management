# Webhooks: tell another system when something changes

Version 0.5.4 (M5-HOOK-01..03, decision ED-74). Who can do this: **Administrators** only (permission
`webhook:manage`; a site-limited administrator does not have it).

A **webhook** sends a short message to an address of yours (your helpdesk, a chat bot, a script) every time
something happens in Axemtra, for example when an asset is checked out. Your system does not have to ask
Axemtra again and again; the message comes to it.

## What can be sent

| Event                  | When                                                                         | `data` holds               |
| ---------------------- | ---------------------------------------------------------------------------- | -------------------------- |
| `asset.created`        | An asset was added.                                                          | the asset                  |
| `asset.updated`        | An asset's details were changed.                                             | the asset                  |
| `asset.checked_out`    | An asset was checked out to a person, a place or another asset.              | the asset                  |
| `asset.checked_in`     | An asset was checked in.                                                     | the asset                  |
| `asset.status_changed` | The status changed (an edit, marked lost or found, disposed of).             | the asset                  |
| `license.expiring`     | A licence ends soon (60, 30 and 7 days before, by the expiry alert settings). | the licence                |
| `stocktake.completed`  | A stocktake was completed.                                                   | the stocktake              |
| `loan.overdue`         | A loaned asset was not returned by its due date (once a day while late).     | the loan (an assignment)   |
| `ping`                 | You pressed **Send test event**.                                             | a short message            |

`data` is the record exactly as the API returns it (`GET /v1/assets/{id}` and so on), read when the message is sent,
normally a few seconds after the change. If you need the record as it is now, read it from the API with its `id`.

## Add an endpoint

1. **Settings > Webhooks > Add endpoint**.
2. **Endpoint URL**: the `https://` address that receives the messages. Addresses inside a private network, the
   computer itself (`localhost`) or a cloud metadata address are refused. Plain `http://` works only for an address
   the installation allows (self-hosted, `OUTBOUND_PRIVATE_ALLOWLIST`).
3. **Description** (optional), then tick the **Events to send**.
4. **Add endpoint**. The **signing secret** appears once. **Copy secret** and store it with your receiver now: you
   will not see it again. If you lose it, rotate it (below).
5. On the endpoint's page press **Send test event**. The **Delivery log** shows the result a moment later.

## What your receiver gets

A `POST` with a JSON body:

```json
{
  "id": "01a254e6-4c42-7474-b177-87591e1c5dfa",
  "type": "asset.checked_out",
  "created_at": "2026-12-08T09:15:02.311Z",
  "data": { "id": "...", "asset_tag": "LAP-0042", "name": "Dell 5440", "status_id": "...", "...": "..." },
  "context": { "assignment_id": "...", "person_id": "..." }
}
```

and these headers:

| Header          | Meaning                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `X-Event-Id`    | The event (same as `id`). A replay sends the same id again: ignore an id you have already handled.       |
| `X-Event-Type`  | The event type (same as `type`).                                                                          |
| `X-Delivery-Id` | This delivery (a replay has a new one).                                                                   |
| `X-Timestamp`   | When it was sent, in seconds since 1970 (Unix time).                                                      |
| `X-Signature`   | `v1=` and the signature. While an old secret is still valid after a rotation: `v1=<new>,v1=<old>`.         |

Answer with any **2xx** status within **10 seconds**. Anything else counts as a failure, also a redirect (redirects
are not followed). Do the slow work after answering.

## Check the signature

The signature is HMAC-SHA256, with the secret as the key, over the text `<X-Timestamp>.<the raw body>`, written as
hex. Check it on the raw body exactly as received (before any JSON parsing), accept the request when **any** `v1=`
value matches, and refuse a timestamp more than 5 minutes away from your clock (that stops someone replaying an old
message).

Node.js (18 or later, no packages):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyWebhook(secret, rawBody, timestamp, signatureHeader) {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  return signatureHeader
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1='))
    .some((part) => {
      const given = Buffer.from(part.slice(3), 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

// Express: app.post('/hook', express.raw({ type: 'application/json' }), (req, res) => {
//   const ok = verifyWebhook(process.env.WEBHOOK_SECRET, req.body.toString('utf8'),
//     req.get('X-Timestamp'), req.get('X-Signature'));
//   if (!ok) return res.sendStatus(401);
//   res.sendStatus(204);  // answer first, then handle JSON.parse(req.body) in the background
// });
```

Python (3.8 or later, standard library only):

```python
import hashlib, hmac, time

def verify_webhook(secret: str, raw_body: bytes, timestamp: str, signature_header: str) -> bool:
    try:
        ts = int(timestamp)
    except ValueError:
        return False
    if abs(time.time() - ts) > 300:
        return False
    expected = hmac.new(secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    return any(
        hmac.compare_digest(part.strip()[3:], expected)
        for part in signature_header.split(",")
        if part.strip().startswith("v1=")
    )

# Flask: ok = verify_webhook(SECRET, request.get_data(), request.headers["X-Timestamp"], request.headers["X-Signature"])
```

PowerShell (Windows PowerShell 5.1 or PowerShell 7):

```powershell
function Test-Webhook([string]$Secret, [string]$RawBody, [string]$Timestamp, [string]$SignatureHeader) {
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if ([math]::Abs($now - [long]$Timestamp) -gt 300) { return $false }
  $hmac = New-Object System.Security.Cryptography.HMACSHA256 (,[Text.Encoding]::UTF8.GetBytes($Secret))
  $hash = $hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("$Timestamp.$RawBody"))
  $expected = -join ($hash | ForEach-Object { $_.ToString('x2') })
  foreach ($part in $SignatureHeader.Split(',')) {
    if ($part.Trim() -eq "v1=$expected") { return $true }
  }
  return $false
}
```

## When delivery fails

A failed message is tried again later: after about 1 minute, 5 minutes, 25 minutes, 2 hours, then every 7 hours,
8 tries in about 24 hours (each wait varies a little so that many retries do not arrive at once). Then it is marked
**Failed** (`dead` in the API). Messages can arrive out of order; use `created_at`.

If the endpoint keeps failing (50 failures in a row, or a message dead after a day with nothing delivered since), it
is **paused** automatically and every Administrator of the whole organisation gets a **Webhook paused** notification
(and an email) naming the receiving server only, never the full address (it can contain a secret). While it
is paused nothing is sent and nothing is kept for it. Fix the receiver, then press **Resume** on the endpoint's page.

## The delivery log

The endpoint's page lists every message of the last 3 months: time, event, status (**Waiting**, **Will retry**,
**Delivered**, **Failed** after the last try, **Cancelled**), the HTTP code and how long it took. Filter by status or event. Open one to
see the headers and body that were sent, the first part of your receiver's answer and every try. **Send again**
makes a new delivery of the same event (same `X-Event-Id`, new `X-Delivery-Id`), signed with the current secret;
resume a paused endpoint first.

## Rotate the secret

**Rotate secret**, under **More** on the endpoint's page, makes a new secret, shown once. Choose how long the old one keeps working:
**24 hours** (the default; both signatures are sent, `v1=<new>,v1=<old>`, so your receiver keeps accepting messages
while you change its setting) or **Stop the old secret now**. The page shows until when the old secret still works.

## Pause, edit, delete

**Pause** stops sending (resume later); **Edit** changes the address, description or events (the secret stays);
**Delete** (under **More**) removes the endpoint and its secret, and cancels messages still waiting.

The same is in the API: `/v1/webhooks` (see `docs/API.md`, tag Webhooks).
