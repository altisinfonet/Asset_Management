# Asset Tracker API: developer documentation

This is the home of the developer documentation. It is for people who write scripts and integrations against the
Asset Tracker REST API: a helpdesk sync, a nightly report, a bulk change from a spreadsheet. The language is kept
simple on purpose, and every page has examples you can copy.

Everything the web app does goes through this same API, so a script can do everything a person can do on screen.

<!-- docs-site:hide:start -->

(M5-API-04, ED-76.) A check in CI, the "UI-API parity gate" ([`../engineering/ci.md`](../engineering/ci.md)), fails
when a screen calls something that is not documented.

<!-- docs-site:hide:end -->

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
| [Rate limits](rate-limits.md)               | run a script that makes many requests: the limit per minute, the headers, what to do at 429 |
| [API changelog](changelog.md)               | want to know what changed in the API, release by release                               |
| [Deprecation policy](deprecation-policy.md) | want to know how long something keeps working once we plan to remove it (6 months)     |

## Reference and tools

- **The API reference.** Every operation with its permission, parameters, an example request, an example answer
  and a curl sample to copy: the [API reference](../engineering/openapi.yaml) and the
  [list of every operation](../API.md). The contract behind it is OpenAPI 3.1; a running server also serves it at
  `GET /v1/openapi.json`.
- **A Postman collection.** [`asset-tracker.postman_collection.json`](asset-tracker.postman_collection.json)
  (format v2.1, also imported by Insomnia), generated from the contract: one request per operation, in a folder per
  area. Import it, set the collection variables `baseUrl` and `apiKey`, and send.

<!-- docs-site:hide:start -->

## Where these pages live (repository notes)

These Markdown files are the one source of the **Developers** section of the public documentation site
(`apps/docs`, served at `docs.<domain>`, ADR 0013); the user guides of `docs/guides` are its **User guides**. The
site reads them at build time, no copies: a page is a file here, its title is the first `# ` heading, and its place
in the sidebar is set in `apps/docs/src/lib/nav.ts` (a unit test fails when a page is missing there). Links between
pages are written as repository links (`errors.md#...`, `../guides/19-api-keys.md`) and become site links; a link to
a document that is not published (`../engineering/...`) is shown as plain text, and the test fails on a link to a
page or an anchor that does not exist. A block between `docs-site:hide:start` and `docs-site:hide:end` comments, like
this one, is for the repository only. The public site leaves the operator console (`/v1/operator/*`) out of the
reference and the Postman collection.

Preview the site while you write:

```sh
pnpm --filter @assettracker/docs dev        # http://localhost:3006, reloads when a page changes (no search)
pnpm --filter @assettracker/docs build      # the static site in apps/docs/out, with the search index
pnpm --filter @assettracker/docs serve      # serve that build on http://localhost:3006 (search works here)
pnpm --filter @assettracker/docs test       # every page renders, every link and anchor resolves
```

Other tools:

- **A self-contained HTML reference.** `node docs/engineering/tools/build-api-reference.mjs` writes
  `build/api-reference/index.html` (Redocly CLI, one file, no server); CI keeps it as a build artifact.
- **A TypeScript client.** `packages/api-client` (`@assettracker/api-client`) is the typed client the web and
  mobile apps use, generated from the contract. It is ready to publish but not published yet; see its
  [README](../../packages/api-client/README.md).

The contract, API.md, the error catalogue, the Postman collection and the client are generated from
`docs/engineering/tools/gen.mjs`, so they never disagree. After a contract change:

```sh
node docs/engineering/tools/gen.mjs docs/engineering/openapi.yaml
node docs/engineering/tools/gen-api-md.mjs
node docs/engineering/tools/gen-dev-docs.mjs
pnpm --filter @assettracker/api-client generate
```

CI fails when one of the generated files is stale ([`../engineering/ci.md`](../engineering/ci.md), "Contract and
developer docs").

<!-- docs-site:hide:end -->
