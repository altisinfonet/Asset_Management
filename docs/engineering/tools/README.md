# Engineering tools

- `gen.mjs` generates `../openapi.yaml`. From the repo root after `pnpm install` (`yaml` is a root devDependency): `node docs/engineering/tools/gen.mjs docs/engineering/openapi.yaml`, then lint with `npx -y @redocly/cli@2.79.0 lint ../openapi.yaml`.
  `openapi.yaml` is generated: never edit it by hand, change `gen.mjs` and regenerate. After a change run `pnpm --filter @axemtra/api-client generate` (CI fails on a stale `packages/api-client/src/generated/schema.ts`) and the API tests, which walk the contract. If `npm i` fails inside the monorepo, copy `gen.mjs` to an empty folder outside the repo, `npm i yaml` there and run it with the absolute path of `openapi.yaml` as the argument.
- `gen-api-md.mjs` refreshes the generated tables of `docs/API.md` (`--check` in CI).
- `gen-dev-docs.mjs` (M5-API-04, ED-76) writes the error catalogue of `docs/developers/errors.md` and the Postman
  collection `docs/developers/axemtra.postman_collection.json` from the contract (`--check` in CI).
- `build-api-reference.mjs` lints the contract and builds the self-contained HTML reference
  `build/api-reference/index.html` (Redocly CLI through `npx`, pinned). Not published.
- Examples, curl samples and problem fixes are made by the `[M5-API-DOCS]` block at the end of `gen.mjs`: a new
  operation gets them automatically; hand-written ones go into its `EXAMPLE_OVERRIDES` map (by operationId).
- The descriptions are public (`GET /v1/openapi.json`, the documentation site): no ids, decisions, server setting
  names or operator console details in them (only in operator operations, which are not published). Tests:
  `apps/api/src/openapi/public-contract.test.ts`, `apps/docs/src/lib/public-material.test.ts`.

# SQL tests

`../tests/run_one.sh <16|17|18>` starts a throwaway `postgres:<ver>` container, applies `../schema.sql`, runs the isolation/constraint suite (102 checks) and prints `PASS=… FAIL=…`. Remove the container afterwards with `docker rm -f atdec<ver>`.
