# @axemtra/api-client

A typed TypeScript client for the Axemtra REST API. Every path, parameter, request body and answer is checked
by the compiler against the API contract (OpenAPI 3.1), because the types are generated from it. The web app and the
mobile app use this same client.

> **Not published yet.** The package is ready to publish (ED-76) but it goes to npm at the Cloud launch, under
> the name `@axemtra/api-client` (founder decision 2026-12-21). Inside this repository use it as the workspace package `@axemtra/api-client`.

## Install

```sh
npm install @axemtra/api-client
```

Node.js 22.13 or newer (it uses the built-in `fetch`), or any browser.

## Use it with an API key

```ts
import { ApiError, createTypedClient } from '@axemtra/api-client';

const api = createTypedClient({
  baseUrl: process.env.AT_BASE_URL, // for example https://app.axemtra.com
  apiKey: process.env.AT_API_KEY, // <prefix>.<secret>, sent as Authorization: Bearer
});

// Read a page of assets. `data` is typed from the contract.
const { data } = await api.GET('/v1/assets', {
  params: { query: { limit: 50, sort: ['asset_tag'] } },
});
for (const asset of data!.data) console.log(asset.asset_tag, asset.name);

// Check an asset out. Check-out requires an Idempotency-Key (the types say so): keep it to retry this one action.
const key = crypto.randomUUID();
try {
  await api.POST('/v1/assets/{id}/checkout', {
    params: { path: { id: assetId }, header: { 'Idempotency-Key': key } },
    body: { person_id: personId, expected_return: '2027-01-15' },
  });
} catch (err) {
  if (err instanceof ApiError && err.code === 'asset-already-checked-out') {
    // expected: somebody has it
  } else throw err;
}
```

## What it does for you

- **Errors:** any answer that is not 2xx throws `ApiError` with `status`, `code` (the problem code), `body` (the
  whole problem document, with `request_id`) and `retryAfterSeconds` (from `Retry-After`).
- **Idempotency-Key:** a fresh key on every `POST`, `PATCH`, `PUT` and `DELETE` outside `/v1/auth/` that has none.
  Where the contract requires a key (check-out, check-in, ...) the types make you pass it; to retry one action
  safely, pass your own key in `params.header['Idempotency-Key']` and reuse it.
- **ETag and If-Match:** the `ETag` of every read is remembered per path and sent as `If-Match` on the next
  `PATCH`, `PUT` or `DELETE` of that path (unless you pass one). A `412` means someone else changed the record: read
  it again.
- **Arrays and custom fields** in query strings are written the way the API expects (`status_id=a,b`,
  `cf[key]=value`).
- **Browser sessions:** in a browser, pass `getCsrfToken` instead of `apiKey`; the client adds `X-CSRF-Token` to
  changes.

`components`, `operations` and `paths` (the generated types) are exported too:

```ts
import type { components } from '@axemtra/api-client';
type Asset = components['schemas']['Asset'];
```

## Documentation

- Developer guides (authentication, pagination, ETag, Idempotency-Key, errors, webhooks): `docs/developers/` in the
  repository.
- The contract: `docs/engineering/openapi.yaml` (also served by the API at `GET /v1/openapi.json`).

## For maintainers

The types are generated: after a contract change run `pnpm --filter @axemtra/api-client generate`; `pnpm test`
fails when `src/generated/schema.ts` is stale. The package version follows the product version (all workspace
`package.json` files are kept equal).

To publish (at the Cloud launch, ED-76): register the npm organisation `axemtra`, set the licence (MIT is decided for
this package; `license` is `UNLICENSED` until then) and add its `LICENSE` file, remove
`"private": true`, then `pnpm --filter @axemtra/api-client publish`. `prepublishOnly` checks that the types match
the contract, builds `dist/` and runs the tests first.
