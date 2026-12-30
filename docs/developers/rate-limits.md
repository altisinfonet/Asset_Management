# Rate limits

All the API keys of one organisation share one budget of requests per minute. This page says how big it is, how a
script sees where it stands, and what to do when it runs out.

## The limit

The budget is counted per organisation, over a fixed one-minute window (the count starts again at the start of each
minute), for all its API keys together:

| Plan       | Requests per minute                     |
| ---------- | --------------------------------------- |
| Free       | 60                                      |
| Starter    | 120                                     |
| Pro        | 600                                     |
| Enterprise | by agreement                            |

Our staff can give an organisation its own limit. A self-hosted installation sets its own default in
its server settings (it can also be switched off).

What is not counted:

- people signed in on the web or the phone (their browser session or the phone's sign-in);
- a request with a wrong or revoked key (it is refused before it is counted);
- the health and readiness checks.

## Where your script stands

Every answer to a request made with an API key carries three headers:

| Header                | Meaning                                                    |
| --------------------- | ---------------------------------------------------------- |
| `RateLimit-Limit`     | Requests allowed this minute.                              |
| `RateLimit-Remaining` | Requests left this minute.                                 |
| `RateLimit-Reset`     | Seconds until the minute ends and the count starts again.  |

An organisation without a limit gets no `RateLimit-*` headers.

```sh
curl -s -D - -o /dev/null "$AT_BASE_URL/v1/assets?limit=1" \
  -H "Authorization: Bearer $AT_API_KEY" | grep -i '^ratelimit'
```

```powershell
$r = Invoke-WebRequest -Uri "$env:AT_BASE_URL/v1/assets?limit=1" -Headers @{ Authorization = "Bearer $env:AT_API_KEY" }
$r.Headers['RateLimit-Remaining']
```

## Over the limit

A request over the limit is refused before anything is read or written, with `429` and the problem code
`too-many-requests`, and a `Retry-After` header: the number of seconds to wait (the same as `RateLimit-Reset`).
Nothing was done, so it is safe to send the same request again once that time has passed.

```js
async function call(url, init = {}) {
  for (;;) {
    const res = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${process.env.AT_API_KEY}` },
    });
    if (res.status !== 429) return res;
    const wait = Number(res.headers.get('Retry-After') ?? '1');
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
}
```

## Stay under it

- Slow down when `RateLimit-Remaining` gets low instead of waiting for a `429`.
- Use the bulk operations (up to 100 records a request) instead of one request per record.
- Read lists with a large `limit` (up to 200, see [Pagination](pagination.md)) and only the pages you need.
- Let [webhooks](webhooks.md) tell you about changes instead of asking every minute.
- Retries after a timeout: send the same `Idempotency-Key` ([Idempotency-Key](idempotency.md)), so a retry never
  does the work twice.

Sign-in is throttled separately: too many failed attempts for one account or one address answer `429`
(`account-locked` or `too-many-requests`) with `Retry-After`. See [Authentication](authentication.md) and the
[error catalogue](errors.md).
