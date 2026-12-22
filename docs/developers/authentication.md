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

**In the web app:** Settings > API keys > **Create API key** (0.5.5, [guide 19](../guides/19-api-keys.md)): name the
key, choose its permissions (grouped by area, with the quick choices **Read only** and **Custodian: check out / check
in**) and an expiry (30, 90 or 365 days, or never). Copy the key from the dialog: it is shown once.

**With the API:** making a key needs a signed-in browser session (a key never holds `apikey:manage`, so a key cannot
make keys). `POST /v1/api-keys` refuses an `Idempotency-Key` (`400 idempotency-key-invalid`): the answer holds the
secret. With curl and a cookie file:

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

A scope is a permission, `resource:action` (for example `asset:read`, `asset:checkout`). List each one: wildcards
(`asset:*`, `*`) are refused for new keys (`422`, code `invalid` at `/scopes/<n>`), and so is `apikey:manage`
(`not-allowed`). Give a key only what the script needs. The list of permissions is in the contract (`x-permission` of
each operation) and in [`../API.md`](../API.md). A scope you do not hold yourself is refused (`403`). An
organisation can have at most 50 keys in use (`409`).

### Revoke a key

```sh
curl -X DELETE "$AT_BASE_URL/v1/api-keys/<id>" -H "Authorization: Bearer $AT_API_KEY"
```

The key stops working at once (it needs `apikey:manage`, so in practice an administrator's browser session or the
Settings page does it). `GET /v1/api-keys` lists the keys with `last_used_at` and `last_used_ip` (when and from where
a key was last used, to the minute), so you can find keys nobody uses any more.

### Status and expiry

`GET /v1/api-keys` (filter `?status=active|expired|revoked`) and `GET /v1/api-keys/{id}` return each key with:

- `owner` (`id`, `display_name`, `email`): the person who made it; the key acts for them.
- `status`: `active`; `expired` (past `expires_at`); `revoked`; `disabled` (the owner is deactivated or archived: the
  key answers `401` until the owner is active again).
- `missing_scopes`: scopes the owner no longer holds. Requests that need them answer `403` until the owner holds them
  again (the screen shows **Limited**).
- `expires_at` (`null` = never), `last_used_at`, `last_used_ip`, `revoked_at`, `created_at`.

A key's permissions cannot be changed: make a new key, switch the script over, revoke the old one.

### Rate limits

All API keys of an organisation together may make a number of requests a minute (a fixed one-minute window; the
plan's rate: Free 60, Starter 120, Pro 600, Enterprise by agreement; a self-hosted installation sets
`RATE_LIMIT_PER_MINUTE`, `0` = no limit; our staff can give an organisation its own limit). The whole story, with a
retry loop, is on [Rate limits](rate-limits.md). Every answer to a key carries:

| Header                | Meaning                                                |
| --------------------- | ------------------------------------------------------ |
| `RateLimit-Limit`     | Requests allowed this minute.                          |
| `RateLimit-Remaining` | Requests left this minute.                             |
| `RateLimit-Reset`     | Seconds until the minute ends and the count starts again. |

Over the limit the answer is `429` with code `too-many-requests` and a `Retry-After` header (the same number of
seconds as `RateLimit-Reset`): wait that long, then go on. Nothing was done for a refused request, so it is safe to
send it again. Write scripts so they slow down when `RateLimit-Remaining` gets low, and use the bulk operations (up to
100 records a request) instead of one request per record. A wrong key is never counted. People signed in on the web
or the phone are not counted. An organisation without a limit gets no `RateLimit-*` headers.

```powershell
$r = Invoke-WebRequest -Uri "$env:AT_BASE_URL/v1/assets?limit=1" -Headers @{ Authorization = "Bearer $env:AT_API_KEY" }
$r.Headers['RateLimit-Remaining']
```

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
Since 0.8.11 the app can also sign in with Google or Microsoft (`POST /v1/auth/mobile/federated/...`): the provider's
page opens in the phone's system browser window, and the answers are those of `POST /v1/auth/mobile/authorize`.
