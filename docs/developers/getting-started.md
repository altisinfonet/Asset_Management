# Getting started

In ten minutes: find the base URL, get an API key, and read your first assets with curl or PowerShell.

## 1. The base URL

The API lives on the same address as the web app, under `/v1`. If you open the app at
`https://oak-valley.assettracker.example`, the API is `https://oak-valley.assettracker.example/v1/...`.

| Where                                  | Base URL                                                   |
| -------------------------------------- | ---------------------------------------------------------- |
| Cloud                                  | the address you sign in at, for example `https://oak-valley.assettracker.example` |
| Your own installation                  | the address of your web app (it forwards `/v1` to the API) |
| A developer machine (`docker compose`) | `http://localhost:3000` (the API itself)                   |

Every path in this documentation already starts with `/v1`. In the examples the base URL is in the variable
`AT_BASE_URL` (no `/` at the end).

Check that you can reach it. `GET /v1/health` needs no key:

```sh
curl "$AT_BASE_URL/v1/health"
```

```json
{ "status": "ok", "checks": { "db": { "status": "ok", "latencyMs": 1.2 } }, "uptimeSeconds": 5321 }
```

## 2. An API key

A script signs in with an **API key**. A key belongs to the person who made it and can never do more than that
person. Only administrators can make keys (permission `apikey:manage`).

A key looks like `Ab3dE5fG7hJ9.<43 more characters>`: a public prefix, a dot, and the secret. It is shown **once**,
when it is made. Store it like a password (a secret manager, an environment variable), never in source code.

How to make one is in [Authentication](authentication.md#make-a-key). Then put it in a variable:

```sh
export AT_BASE_URL="https://oak-valley.assettracker.example"
export AT_API_KEY="Ab3dE5fG7hJ9.paste-the-rest-here"
```

```powershell
$env:AT_BASE_URL = "https://oak-valley.assettracker.example"
$env:AT_API_KEY  = "Ab3dE5fG7hJ9.paste-the-rest-here"
```

## 3. Your first call

Send the key in the `Authorization` header as `Bearer <key>`. Read the first five assets:

```sh
curl "$AT_BASE_URL/v1/assets?limit=5" \
  -H "Authorization: Bearer $AT_API_KEY"
```

```powershell
$headers = @{ Authorization = "Bearer $env:AT_API_KEY" }
$page = Invoke-RestMethod -Uri "$env:AT_BASE_URL/v1/assets?limit=5" -Headers $headers
$page.data | Select-Object asset_tag, name, serial
```

The answer is a page of results:

```json
{
  "data": [
    { "id": "0193c1a0-8e9f-79dd-844d-b883b4f1efef", "asset_tag": "LAP-00042", "name": "Latitude 7440 (room 12)", "serial": "5CG2481XYZ", "...": "..." }
  ],
  "page": { "next_cursor": "eyJrIjpbIjIwMjYtMTItMDgiXX0", "has_more": true }
}
```

`page.next_cursor` gets you the next page: see [Pagination](pagination.md).

## 4. Your first change

Make a location. A change sends JSON with `Content-Type: application/json`:

```sh
curl -X POST "$AT_BASE_URL/v1/locations" \
  -H "Authorization: Bearer $AT_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name": "Room 12", "kind": "room"}'
```

```powershell
$body = @{ name = "Room 12"; kind = "room" } | ConvertTo-Json
$headers = @{
  Authorization     = "Bearer $env:AT_API_KEY"
  "Idempotency-Key" = [guid]::NewGuid().ToString()
}
$room = Invoke-RestMethod -Method Post -Uri "$env:AT_BASE_URL/v1/locations" `
  -Headers $headers -ContentType "application/json" -Body $body
$room.id
```

The answer is `201 Created` with the new location, its `ETag` header (you need it to change the location later, see
[ETag and If-Match](etag-and-if-match.md)) and a `Location` header with its address. The `Idempotency-Key` makes
the request safe to send again after a timeout: see [Idempotency-Key](idempotency.md).

## 5. When something goes wrong

Errors come back as a small JSON document with a stable `code`:

```json
{
  "type": "https://api.assettracker.test/problems/validation",
  "title": "Validation failed",
  "status": 422,
  "code": "validation",
  "errors": [{ "pointer": "/name", "message": "Required", "code": "required" }],
  "request_id": "01JEX4MPLE0REQUEST0000001"
}
```

PowerShell 5.1 turns every error into an exception. The JSON is in `ErrorDetails`:

```powershell
try {
  Invoke-RestMethod -Method Post -Uri "$env:AT_BASE_URL/v1/locations" -Headers $headers `
    -ContentType "application/json" -Body '{}'
} catch {
  $problem = $_.ErrorDetails.Message | ConvertFrom-Json
  "$($problem.status) $($problem.code): $($problem.errors | ForEach-Object pointer)"
}
```

(PowerShell 7 can use `-SkipHttpErrorCheck -StatusCodeVariable status` instead.) Every code, what it means and how
to fix it: [Errors](errors.md).

## Next steps

- Every operation, with an example request and answer: the HTML reference or the contract
  ([README](README.md#reference-and-tools)).
- Try the requests without writing code: import the [Postman collection](asset-tracker.postman_collection.json).
- Be told when something changes instead of asking every few minutes: [Webhooks](webhooks.md).
