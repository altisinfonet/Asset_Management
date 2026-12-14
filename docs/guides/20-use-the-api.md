# Connect a script or another system (the API)

Version 0.5.5 (M5-API-03..05, decision ED-76). Who can do this: **Administrators** make API keys (permission
`apikey:manage`); anyone who writes the script needs only the key.

Everything you can do in the Asset Tracker on screen, a script can do too, through the **API** (the same one the web
app and the phone app use). Use it to bring devices in from another system every night, to send a daily list to a
spreadsheet, or to check out a cart of Chromebooks from your own tool.

This guide is the short version for the person who sets it up. The full developer documentation, with examples in
curl, PowerShell and Node.js, is in [`../developers/`](../developers/README.md).

## Before you start

- Somebody who can write a small script (PowerShell, Python, Node.js) or use a tool such as Postman.
- The address you open the Asset Tracker at, for example `https://app.assettracker.example`. The API is at the
  same address, under `/v1`.

## Steps

1. **Decide what the script may do.** A key gets **scopes**: the permissions it needs, for example `asset:read` to read
   assets, `asset:checkout` and `asset:checkin` to lend them. Give it only what it needs. A key can never do more than
   the person who makes it.
2. **Make an API key.** Settings > API keys > **Create API key** (0.5.5): a name that says what it is for ("Helpdesk
   sync"), the permissions, and an expiry. **Copy the key now**: it is shown once. Step by step in
   [guide 19](19-api-keys.md).
3. **Give the key to the script** in a safe way: a password manager or a secret setting of the tool, never inside the
   script file or an email.
4. **Try it.** In PowerShell:

   ```powershell
   $headers = @{ Authorization = "Bearer <the key>" }
   Invoke-RestMethod -Uri "https://app.assettracker.example/v1/assets?limit=5" -Headers $headers
   ```

   You see five assets. Next steps for the developer: [Getting started](../developers/getting-started.md).
5. **Optional: try it without code.** Import the Postman collection
   [`asset-tracker.postman_collection.json`](../developers/asset-tracker.postman_collection.json) into Postman, set the
   collection variables `baseUrl` (the address above) and `apiKey` (the key), and send any request.

## Good to know

- Times in the API are in UTC (ISO 8601, ending in `Z`); dates without a time (`expected_return`) are calendar days of
  the organisation. `GET /v1/auth/me` returns the organisation's time zone (`tenant.time_zone`) and the one used for
  the person (`effective_time_zone`); reports name the time zone they used (`time_zone`). See guide
  [26](26-time-zones.md).
- **Who did it.** Everything a key does is in the audit log (Settings > Audit log), with the key's name as the actor.
- **Revoke** a key as soon as it is not needed or may have leaked: it stops at once. Make a new one for the script.
- **If the person who made the key leaves**, their keys stop working when their user is disabled. Make new keys from
  another administrator before you disable them.
- **Told, not asked.** If the other system only needs to know when something changes, use a webhook instead
  (guide [18](18-webhooks.md)).

## If something goes wrong

| What you see                         | Why, and what to do                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `401` with code `unauthorized`       | The key is wrong, revoked or expired. Check it was copied whole (the part before and after the dot). |
| `403` with code `forbidden`          | The key lacks a scope for this, or its maker lost the role. Make a key with the right scope.        |
| `404` on a record you can see on screen | The record is outside what the key's maker may see (another site), or the id is wrong.          |
| `429`                                | Too many requests: the script must wait the seconds in `Retry-After`.                              |

Every error and its fix: [Errors](../developers/errors.md).

Related: [7 People and logins](07-people-and-logins.md) (roles), [17 The audit log](17-audit-log.md),
[18 Webhooks](18-webhooks.md).
