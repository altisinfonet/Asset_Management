# API keys: let a script or another system use Asset Tracker

Version 0.5.5 (M5-API-01, M5-API-02, decision ED-75). Who can do this: **Administrators** only (permission
`apikey:manage`; a site-limited administrator does not have it).

An **API key** is a password for a program. A script, a spreadsheet or another system (a helpdesk, an inventory
tool) sends it with each request and can then read or change your data through the API, but only in the ways you
allowed when you made the key.

## Good to know first

- A key **acts for you**, the person who made it (its **owner**). It can never do more than you can do at that
  moment. If you lose a permission later, the key loses it too. If your account is deactivated, the key stops working
  (it shows as **Disabled**) until your account is active again.
- If your access is limited to a site, the key is limited to the same site.
- Everything done with a key is in the **Audit log** under the key's name, marked "(API key)".
- The key is shown **once**. We keep only a fingerprint of it. If you lose it, revoke it and make a new one.
- Give each script its own key and only the permissions it needs. Then you can stop one script without touching the
  others.

## Create a key

1. **Settings > API keys > Create API key**.
2. **Name**: what the key is for, for example "Helpdesk sync".
3. **Expires**: in 30, 90 (the default) or 365 days, or **Never**. A key that expires is safer; you can always make a
   new one.
4. **Permissions**: tick what the key may do. They are grouped by area (Assets, People and users, Locations, ...).
   Only the permissions you have yourself are listed. Two quick choices:
   - **Read only**: the key can look at everything you can see, and change nothing.
   - **Custodian: check out / check in**: see assets, people and places, and check assets out and in.
5. **Create key**. The key appears once. **Copy key** and store it where the script can read it (a password manager,
   a secret store). Then **Done**.

A key never gets the permission to make other keys.

## Use the key

Send it in the `Authorization` header of every request:

```bash
curl -H "Authorization: Bearer <your key>" https://<your Asset Tracker address>/v1/assets?limit=5
```

PowerShell:

```powershell
$headers = @{ Authorization = "Bearer <your key>" }
Invoke-RestMethod -Uri "https://<your Asset Tracker address>/v1/assets?limit=5" -Headers $headers
```

Requests with a key need no sign-in and no `X-CSRF-Token`. What every request and answer looks like is in the API
reference ([API.md](../API.md)).

## The list

Each key shows its name, owner, how many permissions it has, when it was made, when it expires, when it was **last
used** (and from which address; updated at most once a minute) and its status:

| Status       | Meaning                                                                              |
| ------------ | ------------------------------------------------------------------------------------ |
| **Active**   | The key works.                                                                       |
| **Expired**  | Its expiry date has passed. Make a new key.                                          |
| **Revoked**  | Someone revoked it. It never works again.                                            |
| **Disabled** | Its owner's account is deactivated or archived. It works again if the owner is active. |

**Limited: the owner no longer has ...** means the owner lost some of the key's permissions. Requests that need them
are refused (`403`) until the owner has them again.

Use **Show** to see only active, expired or revoked keys.

## Revoke a key

Press **Revoke** on the key, then **Revoke key**. Scripts that use it stop working at once. The key stays in the list
as **Revoked**. An organisation can have at most 50 keys in use; revoke the ones you no longer need.

## How many requests a key may make

All the keys of your organisation together may make a number of requests per minute (in the Cloud it depends on
your plan: Free 60, Starter 120, Pro 600; see [Rate limits](../developers/rate-limits.md)). Every answer tells your script where it stands:

| Header                | Meaning                                         |
| --------------------- | ----------------------------------------------- |
| `RateLimit-Limit`     | Requests allowed this minute.                   |
| `RateLimit-Remaining` | Requests left this minute.                      |
| `RateLimit-Reset`     | Seconds until the minute ends and the count starts again. |

When the minute is used up, the answer is `429 Too Many Requests` with a `Retry-After` header (seconds). Wait that
long and try again; good scripts slow down when `RateLimit-Remaining` gets low. People using the web app or the phone
app are not counted. If your organisation needs more, ask us: we can raise your limit.

**Self-hosted:** the limit is `RATE_LIMIT_PER_MINUTE` in the server settings (`0` = no limit). One organisation's own
limit: `cli tenant:api-limit --slug <slug> --per-minute <number>|unlimited|default`.

## Questions

- **Can I see the key again?** No. Revoke it and make a new one.
- **Can I change a key's permissions?** No. Make a new key with the right permissions, switch the script over, then
  revoke the old one.
- **Someone left the company. What happens to their keys?** When their account is deactivated, their keys stop. Make
  new keys under your own account for the scripts that still need them.
