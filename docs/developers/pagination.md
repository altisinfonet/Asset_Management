# Pagination

Every list (`GET /v1/assets`, `GET /v1/people`, `GET /v1/audit-log`, ...) answers one **page** at a time and a
**cursor** that points at the next page.

## The parameters

| Parameter       | What it does                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `limit`         | How many records in a page: 1 to 200. Default 50. (A few lists say otherwise in the reference, for example the rows of an import: 1 to 500, default 100.) |
| `cursor`        | Where to go on. Take it from `page.next_cursor` of the previous answer. Leave it out for page 1. |
| `sort`          | The order, for example `name` or `-created_at` (`-` = newest or highest first). Several, comma-separated: `-purchase_date,name`. Each list says which fields it can sort by. |
| `include_total` | `true` adds `page.total` (the number of records in the whole list). It costs an extra count, so ask only when you show it. |

Filters are ordinary query parameters (`?status_id=...&location_id=...`); a list of values is comma-separated.

## The answer

```json
{
  "data": [ { "id": "0193c1a0-...", "asset_tag": "LAP-00042" }, { "id": "0193c1a0-...", "asset_tag": "LAP-00043" } ],
  "page": { "next_cursor": "eyJrIjpbIjIwMjYtMTItMDgiXX0", "has_more": true }
}
```

- `has_more: true` and a `next_cursor`: there is another page.
- `has_more: false` and `next_cursor: null`: this was the last page.

## Read every page

```sh
cursor=""
while :; do
  page=$(curl -s "$AT_BASE_URL/v1/assets?limit=200${cursor:+&cursor=$cursor}" \
    -H "Authorization: Bearer $AT_API_KEY")
  echo "$page" | jq -r '.data[] | [.asset_tag, .name] | @tsv'
  cursor=$(echo "$page" | jq -r '.page.next_cursor // empty')
  [ -z "$cursor" ] && break
done
```

```powershell
$headers = @{ Authorization = "Bearer $env:AT_API_KEY" }
$all = @()
$cursor = $null
do {
  $uri = "$env:AT_BASE_URL/v1/assets?limit=200"
  if ($cursor) { $uri += "&cursor=$([uri]::EscapeDataString($cursor))" }
  $page = Invoke-RestMethod -Uri $uri -Headers $headers
  $all += $page.data
  $cursor = $page.page.next_cursor
} while ($cursor)
"$($all.Count) assets"
```

```js
// Node 22+ (fetch is built in)
async function* readAll(path) {
  let cursor;
  do {
    const url = new URL(`${process.env.AT_BASE_URL}${path}`);
    url.searchParams.set('limit', '200');
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${process.env.AT_API_KEY}` } });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const page = await res.json();
    yield* page.data;
    cursor = page.page.next_cursor;
  } while (cursor);
}
for await (const asset of readAll('/v1/assets')) console.log(asset.asset_tag);
```

## Rules

- **Treat the cursor as a closed box.** Do not build or change it; just send it back.
- **Keep `sort` and the filters the same** while you follow the cursors of one list. A cursor made for another
  order or other filters answers `400` with code `invalid-cursor`. Start again without a cursor.
- **No record twice, none skipped.** The order always ends with the record id, so records with the same value (the
  same `created_at`, the same name) keep a fixed order and never move between pages. Records added while you read
  appear on a later page if they sort after your position.
- A wrong `limit` (0, 500, `abc`) answers `400` with code `bad-request` and the parameter in
  `errors[].pointer` (`query:limit`).
