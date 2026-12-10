# Asset Tracker API: developer documentation

This is the home of the developer documentation (M5-API-04, ED-76). It is for people who write scripts and
integrations against the Asset Tracker REST API: a helpdesk sync, a nightly report, a bulk change from a spreadsheet.
The language is kept simple on purpose, and every page has examples you can copy.

Everything the web app does goes through this same API. A check in CI (the "UI-API parity gate",
[`../engineering/ci.md`](../engineering/ci.md)) fails when a screen calls something that is not documented, so a
script can do everything a person can do on screen.

## Start here

1. [Getting started](getting-started.md): the base URL, an API key, your first call with curl and PowerShell.
2. [Authentication](authentication.md): browser sessions and API keys, which to use when.

## How the API behaves

| Page                                        | Read it when you                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Pagination](pagination.md)                 | read a list with more than one page (`limit`, `cursor`, `page.next_cursor`)             |
| [ETag and If-Match](etag-and-if-match.md)   | change or delete a record (every update needs the version you read)                    |
| [Idempotency-Key](idempotency.md)           | retry a request safely after a timeout (check-out, check-in, stock, imports, ...)      |
| [Errors](errors.md)                         | handle an error: the problem document and the catalogue of every code, with the fix    |
| [Webhooks](webhooks.md)                     | want to be told when something changes, and check the signature of what you receive    |
| [API changelog](changelog.md)               | want to know what changed in the API, release by release                               |
| [Deprecation policy](deprecation-policy.md) | want to know how long something keeps working once we plan to remove it (6 months)     |

## Reference and tools

- **The contract.** [`../engineering/openapi.yaml`](../engineering/openapi.yaml) (OpenAPI 3.1) is the source of
  truth: every operation, its permission (`x-permission`), parameters, an example request, an example answer and a
  curl sample (`x-codeSamples`). A running server also serves it at `GET /v1/openapi.json`. The short table of
  every operation is [`../API.md`](../API.md).
- **An HTML reference.** One self-contained page with the whole reference (search, examples, schemas):
  `node docs/engineering/tools/build-api-reference.mjs` writes `build/api-reference/index.html`. Open it in a
  browser; it needs no server. It is not published on the internet yet.
- **A Postman collection.** [`asset-tracker.postman_collection.json`](asset-tracker.postman_collection.json)
  (format v2.1, also imported by Insomnia), generated from the contract: one request per operation, in a folder per
  area. Import it, set the collection variables `baseUrl` and `apiKey`, and send.
- **A TypeScript client.** `packages/api-client` (`@assettracker/api-client`) is the typed client the web and
  mobile apps use, generated from the contract. It is ready to publish but not published yet; see its
  [README](../../packages/api-client/README.md).

All four are generated from `docs/engineering/tools/gen.mjs`, so they never disagree. After a contract change:

```sh
node docs/engineering/tools/gen.mjs docs/engineering/openapi.yaml
node docs/engineering/tools/gen-api-md.mjs
node docs/engineering/tools/gen-dev-docs.mjs
pnpm --filter @assettracker/api-client generate
```

CI fails when one of the generated files is stale ([`../engineering/ci.md`](../engineering/ci.md), "Contract and
developer docs").
