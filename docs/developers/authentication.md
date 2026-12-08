# Authentication

The API knows three kinds of caller. A script or an integration uses an **API key**.

| Who                       | Credential                                                         | Sends                                   |
| ------------------------- | ------------------------------------------------------------------ | --------------------------------------- |
| A script, an integration  | an **API key**                                                     | `Authorization: Bearer <key>`           |
| The web app in a browser  | a **session cookie** (`__Host-at_session`) after signing in        | the cookie, and `X-CSRF-Token` on changes |
| The mobile app            | a short-lived access token from the mobile sign-in                 | `Authorization: Bearer <access token>`  |

The organisation is taken **only** from the credential. You never send an organisation id. A record of another
organisation answers `404`, exactly like a record that does not exist.

## API keys

- A key belongs to the person who made it. It can **never do more than that person**: every request is checked
  against the key's scopes **and** the person's current roles. When the person loses a role, the key loses it too;
  when the person is disabled or archived, the key stops working.
- A key has a name, a list of **scopes** (permissions such as `asset:read`), and optionally an expiry date.
- The full key is shown **once**. Only a hash of the secret is stored; nobody can show it to you again. If you lose
  it, revoke it and make a new one.
- What a key does is written to the audit log with the key as the actor (`actor_type: api_key`).

### Send a key

```sh
curl "$AT_BASE_URL/v1/auth/me" -H "Authorization: Bearer $AT_API_KEY"
```

```powershell
Invoke-RestMethod -Uri "$env:AT_BASE_URL/v1/auth/me" -Headers @{ Authorization = "Bearer $env:AT_API_KEY" }
```

`GET /v1/auth/me` shows who the key acts for and its permissions (`auth.method` is `api_key`, `auth.scopes` the
key's scopes). With a key you do **not** send `X-CSRF-Token`, and no cookie.

A wrong, revoked or expired key answers `401` with code `unauthorized`. A key without the permission an operation
needs answers `403` with code `forbidden`. The permission of each operation is its `x-permission` in the contract
(and the "Permission" column of [`../API.md`](../API.md)).

### Make a key

You need the permission `apikey:manage` (administrators have it).

**In the web app:** Settings, API keys (added in 0.5.5): name the key, choose its scopes and, if you want, an expiry
date. Copy the key from the dialog: it is shown once.

**With the API:** making a key needs a signed-in browser session (an existing key can make keys too, within its own
scopes). With curl and a cookie file:

```sh
# 1. Sign in; keep the cookie and read the CSRF token from the answer
curl -c cookies.txt -X POST "$AT_BASE_URL/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email": "ana.silva@example.org", "password": "your password"}'
# -> {"status": "authenticated", "csrf_token": "...", ...}
#    (with two-step verification: "mfa_required"; finish with POST /v1/auth/mfa/verify)

# 2. Make the key
curl -b cookies.txt -X POST "$AT_BASE_URL/v1/api-keys" \
  -H "X-CSRF-Token: <csrf_token from step 1>" \
  -H "Content-Type: application/json" \
  -d '{"name": "Helpdesk sync", "scopes": ["asset:read", "person:read"], "expires_at": "2027-12-31T00:00:00Z"}'
# -> 201 {"id": "...", "key_prefix": "Ab3dE5fG7hJ9", "secret": "Ab3dE5fG7hJ9.<...>", ...}
```

The session cookie is `Secure`: over plain `http` (a developer machine) the server uses the name `at_session` instead
when `SESSION_COOKIE_SECURE=false`.

### Scopes

A scope is a permission, `resource:action` (for example `asset:read`, `asset:checkout`), or every action on one
resource, `resource:*` (for example `asset:*`). `*` alone is not allowed: give a key only what the script needs.
The list of permissions is in the contract (`x-permission` of each operation) and in
[`../API.md`](../API.md). A scope you do not hold yourself is refused (`403`).

### Revoke a key

```sh
curl -X DELETE "$AT_BASE_URL/v1/api-keys/<id>" -H "Authorization: Bearer $AT_API_KEY"
```

The key stops working at once. `GET /v1/api-keys` lists the keys with `last_used_at` (when a key was last used, to
the minute), so you can find keys nobody uses any more.

### Scopes and expiry

<!-- [M5-API-KEYS] planned behaviour, reconciled when API keys (M5-API-01) are merged -->

> **Planned for 0.5.5 (M5-API-01).** The Settings > API keys page lists every key with its owner, scopes, expiry and
> last use, makes a key (shown once, with a copy button) and revokes one. Keys may also get an owner other than
> their creator and a reminder before they expire. Until that page ships, use the API calls above. The rules on this
> page (never more than the creator, shown once, stored hashed, audited as `api_key`) do not change.

### Rate limits

<!-- [M5-API-KEYS] planned behaviour, reconciled when rate limits (M5-API-02) are merged -->

> **Planned for 0.5.5 (M5-API-02).** Requests are counted per organisation per minute, with a limit by plan (for
> example 60, 120 or 600 requests a minute). Every answer carries `RateLimit-Limit`, `RateLimit-Remaining` and
> `RateLimit-Reset` (seconds until the window starts again). Over the limit the answer is `429` with code
> `too-many-requests` and a `Retry-After` header: wait that many seconds, then go on. Write scripts so they slow down
> when `RateLimit-Remaining` gets low, and use the bulk operations (up to 100 records a request) instead of one
> request per record.

Sign-in is already throttled today: too many failed attempts for one account or one address answer `429`
(`account-locked` or `too-many-requests`) with `Retry-After`.

## Browser sessions

The web app signs in with `POST /v1/auth/login` (and `POST /v1/auth/mfa/verify` with two-step verification). The
server sets the session cookie `__Host-at_session` (HttpOnly, Secure, SameSite=Lax) and returns a `csrf_token`. Every
change made with the cookie must send that token in `X-CSRF-Token`; without it the answer is `403 csrf-invalid`.

A session ends after a time without use and after an absolute lifetime (`GET /v1/auth/me` shows both in `session`);
after that the answer is `401 session-expired`. A few operations are for a person at a browser only (your own
sessions, your two-step verification): they are marked `x-self-service` in the contract and refuse an API key.

Use a session for tools that act for a person who is signed in. Use an API key for anything that runs on its own.

## The mobile app

The mobile app signs in through the browser with PKCE (`POST /v1/auth/mobile/authorize`, `.../token`) and then sends a
short-lived access token as `Authorization: Bearer`. These tokens are for the app only; do not use them in scripts.
