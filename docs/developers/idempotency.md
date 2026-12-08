# Idempotency-Key: retry without doing it twice

A request can time out after the server did the work. Did the check-out happen or not? With an `Idempotency-Key` you
do not have to know: send the **same request with the same key** again, and the server answers with the result of
the first one instead of doing it again.

## How to use it

1. Before you send a change, make a new key: a UUID is perfect (`uuidgen`, `[guid]::NewGuid()`,
   `crypto.randomUUID()`). 8 to 255 visible characters.
2. Send it in the `Idempotency-Key` header.
3. If you get no answer (timeout, lost connection, `5xx`), send exactly the same request with the **same** key.
4. For the next, different action, make a **new** key.

```sh
KEY=$(uuidgen)
curl -X POST "$AT_BASE_URL/v1/assets/$ID/checkout" \
  -H "Authorization: Bearer $AT_API_KEY" \
  -H "Idempotency-Key: $KEY" \
  -H "Content-Type: application/json" \
  -d '{"person_id": "'"$PERSON"'", "expected_return": "2027-01-15"}'
# timeout? run the same command again with the same $KEY
```

```powershell
$key = [guid]::NewGuid().ToString()
$headers = @{ Authorization = "Bearer $env:AT_API_KEY"; "Idempotency-Key" = $key }
$body = @{ person_id = $personId; expected_return = "2027-01-15" } | ConvertTo-Json
foreach ($try in 1..3) {
  try {
    $result = Invoke-RestMethod -Method Post -Uri "$env:AT_BASE_URL/v1/assets/$id/checkout" `
      -Headers $headers -ContentType "application/json" -Body $body -TimeoutSec 30
    break
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) { throw }   # the server answered with an error: do not retry blindly
    Start-Sleep -Seconds (2 * $try)        # no answer: retry with the same key
  }
}
```

## What the server answers

| Situation                                            | Answer                                                                 |
| ---------------------------------------------------- | ---------------------------------------------------------------------- |
| First time                                           | the normal answer                                                      |
| Same key, same body, the first one finished          | the **stored** answer of the first request, with `Idempotent-Replayed: true` |
| Same key, same body, the first one is still running  | `409` with code `idempotency-key-in-flight`: wait a moment, retry      |
| Same key, **different** body                         | `422` with code `idempotency-key-reuse`: a key is for one request only |
| A key that is too short, too long or not ASCII       | `400` with code `idempotency-key-invalid`                              |

Keys belong to the caller (the API key or the person) and are kept for **24 hours**. After that the same key starts
a new request.

## Where it is required, accepted or refused

- **Required** on actions that must never happen twice: check-out, check-in and transfer (assets and accessories),
  undo of a custody action, stock movements of consumables, receiving assets, label batches, licence seat assignment
  and reassignment, loaner check-out and quick check-out, returning loans, stocktake scans and completion, and
  committing an import or a Snipe-IT run. Without a key these answer `400` with code `idempotency-key-required`.
- **Accepted** (optional, recommended for scripts) on every other `POST`, `PATCH`, `PUT` and `DELETE`.
- **Refused** where the answer holds a secret that must not be stored for a replay: making a webhook endpoint and
  rotating its secret (`400 idempotency-key-invalid`). Sign-in and the other `/v1/auth/*` operations take no key.

The exact rule of each operation is in the contract: the `Idempotency-Key` header parameter (`required: true` when it
is required; not listed when the operation ignores or refuses a key), and the "Requires" column of [`../API.md`](../API.md).
