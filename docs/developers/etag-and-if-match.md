# ETag and If-Match: change only what you have seen

Two people (or a person and a script) can change the same record at the same time. To stop one change silently
overwriting the other, every change says **which version** of the record it was made on.

## How it works

1. Every record has a version. A `GET` of one record returns it in the `ETag` header, for example `ETag: W/"7"`.
   Creates and updates return the new `ETag` too.
2. To change (`PATCH`) or delete (`DELETE`) the record, send that value back in `If-Match`.
3. If the record changed since you read it, the server refuses: `412` with code `precondition-failed`. Nothing was
   changed. Read the record again, apply your change to the new version, and send it with the new `ETag`.
4. If you forget `If-Match`, the answer is `428` with code `precondition-required`.

Which operations need `If-Match` is in the contract (the `If-Match` header parameter is `required: true`) and in the
"Requires" column of [`../API.md`](../API.md).

## Example

```sh
# 1. Read the asset and keep its ETag
curl -si "$AT_BASE_URL/v1/assets/$ID" -H "Authorization: Bearer $AT_API_KEY" | grep -i '^etag'
# ETag: W/"7"

# 2. Change it, saying which version you changed
curl -X PATCH "$AT_BASE_URL/v1/assets/$ID" \
  -H "Authorization: Bearer $AT_API_KEY" \
  -H 'If-Match: W/"7"' \
  -H "Content-Type: application/json" \
  -d '{"name": "Latitude 7440 (library)"}'
# 200, ETag: W/"8"
```

```powershell
$headers = @{ Authorization = "Bearer $env:AT_API_KEY" }
$res = Invoke-WebRequest -Uri "$env:AT_BASE_URL/v1/assets/$id" -Headers $headers -UseBasicParsing
$etag = $res.Headers["ETag"]

$headers["If-Match"] = $etag
$body = @{ name = "Latitude 7440 (library)" } | ConvertTo-Json
try {
  Invoke-RestMethod -Method Patch -Uri "$env:AT_BASE_URL/v1/assets/$id" -Headers $headers `
    -ContentType "application/json" -Body $body
} catch {
  if ($_.Exception.Response.StatusCode.value__ -eq 412) { "Someone else changed it first: read it again." }
  else { throw }
}
```

(`Invoke-RestMethod` does not show response headers in PowerShell 5.1; use `Invoke-WebRequest` to read the `ETag`.)

## Good to know

- The tag is **weak** (`W/"..."`): compare it as a whole string, do not parse it.
- `If-Match: *` means "whatever the current version is". Use it only when you really want to overwrite.
- A malformed `If-Match` (not `W/"<version>"`) is `400 bad-request`, never a silent mismatch.
- Check-out, check-in and transfer accept an optional `If-Match` with the asset's version: send it when a person
  decided on what they saw. Without it they still never collide: they queue on the server, and the loser of a race
  gets `409` (for example `asset-already-checked-out`). Their answer contains the updated asset and its new `ETag`,
  so you can make the next call without reading again.
