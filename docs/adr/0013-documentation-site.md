# ADR 0013: The public documentation site: Next.js static export reading docs/ at build time, Redoc for the API reference, Pagefind search

Status: PROPOSED (Claude, 2026-12-16); needs founder sign-off like every ADR.
Date: 2026-12-16. Stories: M6-GTM-01 (public website and docs), the founder's request of 2026-12-16. Decision log:
`docs/engineering/decisions.md` ED-76 (the developer docs are published at launch). Inputs: ADR 0002 (static export,
edge requirements), `apps/site` (the website, its brand settings and languages), ED-83 (Help links the guides),
plan decision 37 (languages).

## Context

The founder asked for a documentation site at `docs.<domain>` (the domain is not chosen yet). Until now the user
guides (`docs/guides`) were rendered by the website at `/help/<slug>/`, the developer docs (`docs/developers`) were
Markdown in the repository only, and the API reference was a self-contained Redoc page built by CI and published
nowhere (ED-76). The site must:

- read the Markdown of `docs/guides` and `docs/developers` at build time (one source, no copies);
- render every public operation of `docs/engineering/openapi.yaml` with copyable curl samples, in the brand;
- search the guides and the developer pages on a static host, with `/` and Ctrl K;
- look like the website (tokens of `packages/ui-tokens`, the same header and footer look), light and dark, 375 px,
  axe-clean, right to left, six languages for its menus;
- build with the monorepo and deploy on Coolify like `apps/site`.

## Options considered

1. **Astro Starlight.** Purpose-built: sidebar, search (Pagefind), i18n and RTL out of the box. But a second framework
   in the monorepo (Astro, its Markdown pipeline, its own component model) for a team of one; the brand would be
   re-created in Starlight's theme variables instead of shared with the website; the guides' link rewriting, product
   name and image handling that the website already has would be rewritten; its i18n expects translated content trees
   and its RTL, OG and sitemap behaviour differ from the website's. New packages with their own release cadence.
2. **Docusaurus / VitePress / Nextra.** The same objections (React or Vue with their own routing and theming); Nextra
   is Next.js but brings its own layout system and MDX, and its current major is younger than the 2-week rule likes.
3. **Next.js static export, like `apps/site` (chosen).** The same stack, versions and tooling (Next 16, Tailwind 4,
   the tokens, `marked` already used for the guides, vitest, Playwright with axe, the static server and its security
   headers, the i18n check and the RTL check). What a docs framework would give is small to write: a sidebar from a
   list, a table of contents from the headings, previous / next, heading anchors, copy buttons. Search and the API
   reference are the two parts worth taking from purpose-built tools, and both work inside a static Next.js site.

For the API reference: **Redoc 2.5.4** (MIT, maintained 2.x line, published 2026-09-10), its standalone bundle served
from the site (no CDN). Considered and rejected: **Scalar** (MIT, but 53 MB with an AI chat and a request client, and
it loads fonts from its CDN unless told not to), **Redoc 3** (a router-based rewrite whose operation URLs need a
server-side fallback on a static host, and it sends usage telemetry unless `disableTelemetry` is set), **Stoplight
Elements** (heavier, its strength is the "Try it" panel we cannot offer, below). Redoc 2 renders the contract's
`x-codeSamples` (the curl sample of every operation, ED-76) with a copy button, has its own menu and search, and uses
plain `#tag/<tag>/operation/<id>` anchors that work on any static host.

For search: **Pagefind 1.6.0** (MIT, 2026-11-01): it indexes the built HTML after `next build` into static chunks and
a small WebAssembly module, one index per `<html lang>`, and needs no server.

## Decision

- **`apps/docs`** (`@assettracker/docs`): Next.js 16 static export (`out/`), one root layout per language like the
  website (`app/(en)`, `app/[lang]` for `hi`, `es`, `fr`, `de`, `ar`; `<html lang dir>`, Arabic right to left), the
  website's tokens, fonts and header/footer look. Settings in `apps/docs/docs.config.ts`: `NEXT_PUBLIC_DOCS_URL` (its
  own address: canonical URLs, sitemap, robots, Open Graph; default `https://docs.assettrack.com` until the domain is
  chosen), `NEXT_PUBLIC_DOCS_PRODUCT_NAME`, `NEXT_PUBLIC_DOCS_SITE_URL`, `NEXT_PUBLIC_DOCS_APP_URL`,
  `NEXT_PUBLIC_DOCS_API_URL` (the server the reference names), `NEXT_PUBLIC_DOCS_SUPPORT_EMAIL`.
- **Content, one source.** `src/lib/content.ts` reads `docs/guides/NN-*.md` (guide 10, the founder's Expo Go test
  guide, excluded), `docs/developers/*.md` and the customer changelog `docs/guides/changelog.md` at build time.
  Repository links become site links (`../developers/errors.md#x` -> `/developers/errors/#x`, `openapi.yaml` -> `/api/`,
  the Postman collection -> a download); a link to a document that is not public (engineering docs) is shown as text.
  A block between `<!-- docs-site:hide:start -->` and `<!-- docs-site:hide:end -->` is for the repository only. The
  sidebar's grouping is `src/lib/nav.ts`; a unit test fails when a guide or developer page is in no group.
- **Sections and URLs.** `/guides/` (generated index by topic) and `/guides/<slug>/` (the same file names as the
  website's `/help/<slug>/`), `/developers/` (README.md) and `/developers/<slug>/`, `/api/` (Redoc),
  `/api/operations/` (every operation as a static list: found by search, works without script, links into the
  reference), `/changelog/`, `/downloads/openapi.json`, `/downloads/asset-tracker.postman_collection.json`.
- **The operator console is not published.** `/v1/operator/*` (`x-operator: true`, tag Operator, 37 operations) is our
  staff's tool, never reachable with a customer's credentials and outside the deprecation promise (ED-76); the public
  contract and the published Postman collection leave it out (`scripts/lib/openapi-public.mjs`). 332 operations remain.
- **No "Try it".** A browser on `docs.<domain>` calling the API at `app.<domain>/v1` would need the API to answer CORS
  to the docs' origin (with credentials for the session cookie, or with a pasted API key in a third-party page), and a
  proxy would put customers' keys through our docs host. Both weaken the API's CORS (today only the website's origin,
  for the public price list). Redoc has no "Try it" panel; the page says so and points at the curl samples.
- **Changelog.** A curated `docs/guides/changelog.md` in plain words (what a person on the web or the phone notices),
  not derived from `docs/VERSION.md` (engineering detail: audit numbers, endpoints, decisions). The release steps
  (`docs/engineering/contributing.md`) add an entry for every release a customer can see. The API changelog stays
  `docs/developers/changelog.md`.
- **Languages.** The chrome (menus, search, "On this page", notes) is translated in all six languages through
  `src/i18n` (checked by `scripts/ci/i18n-check.mjs`, set `docs`); the text of the pages stays English until a
  reviewed translation exists (`docs/guides/<lang>/<slug>.md` next to the English file is picked up then). A page in
  another language shows a short note, marks the text `lang="en" dir="ltr"`, and names the English page as canonical.
  Logical CSS only (`scripts/ci/rtl-check.mjs`, set `docs`).
- **Search.** `scripts/build-search-index.mjs` runs Pagefind over `out/` after `next build`; only `data-pagefind-body`
  (each page's article, the operations list) is indexed. The dialog opens with the header button, `/` or Ctrl K.
- **Links into the docs, with a fallback.** One setting per app; empty keeps today's behaviour:
  - website: `NEXT_PUBLIC_SITE_DOCS_URL` (`site.config.ts`). Set: the header's and footer's "Help" become "Docs" and
    lead to the docs, the features, contact and 404 pages link the docs' guides, and `/help/` and `/help/<slug>/`
    become forwarding pages (`<meta http-equiv="refresh">` to `/guides/` and `/guides/<slug>/`, `noindex`, canonical
    on the docs, left out of the sitemap). The edge may answer `301` for `/help/*` instead (below).
  - web app: `NEXT_PUBLIC_DOCS_URL` (`apps/web/src/lib/site-url.ts`): Help links `/guides/<slug>/` on the docs.
  - phone app: `EXPO_PUBLIC_DOCS_URL`, or `CLOUD_DOCS_URL` in `apps/mobile/src/lib/config.ts` (empty until the domain
    is chosen): Help and support opens the docs' guide list.
  - the shared helpers `helpGuidesIndexUrl` / `helpGuideUrl` of `@assettracker/schemas` choose between them.
  - The API's problem `type` URLs are not documentation links (`https://api.assettracker.test/problems/<code>`,
    `PROBLEM_TYPE_BASE`) and stay as they are: they are identifiers clients compare, and changing them would be a
    breaking change. The error catalogue (`/developers/errors/`) lists every code.

## Build, serve and deploy

- `pnpm --filter @assettracker/docs build` -> `apps/docs/out/` (static files with the search index in
  `out/pagefind/`); `prebuild` copies the guide images, the public contract as JSON, the Postman collection and the
  Redoc bundle into `public/` (git-ignored). `dev` serves on port 3006 (no search in dev); `serve` serves `out/` on
  3006 with the security headers.
- **Coolify / Docker.** Like the website: a static site behind the edge. In Coolify, a "Static" build pack (or a
  Dockerfile `FROM node:24 AS build` running `pnpm install --frozen-lockfile && pnpm turbo run build
  --filter=@assettracker/docs...` with the `NEXT_PUBLIC_DOCS_*` build variables, then `FROM caddy` or `nginx` serving
  `apps/docs/out`), on the host `docs.<domain>`. Build on Linux (ADR 0002 "Segment prefetch files"). The edge follows
  ADR 0002's "Edge requirements" (directory index, `404.html`, `_next/static/*` immutable, HTML `no-cache`; also
  `pagefind/*` may be cached) and sends the headers of `apps/docs/scripts/lib/security-headers.mjs` (the website's:
  `frame-ancestors 'none'`, `base-uri 'none'`, `object-src 'none'`, `form-action 'self'`, nosniff, DENY,
  strict-origin-when-cross-origin, COOP same-origin, HSTS) and, since 2026-12-17 (ED-92), an enforcing CSP:
  `default-src 'none'`, `script-src 'self' 'wasm-unsafe-eval'` (Pagefind) plus each page's hashes from a meta tag written by
  `pnpm build`, `style-src 'self' 'unsafe-inline'` (Redoc), `img-src 'self' data: https://cdn.redoc.ly`, `worker-src 'self' blob:`. The docs need no CORS on the API and no API access from the browser.
  Since 0.8.9 (unreleased; ED-103) `serve-static.mjs`, which the Coolify image runs, also asks the API for the operator's logo
  and tab icon (`BRANDING_API_URL`); a host that serves only the files shows the built-in ones.
- **Website forwarding at the edge (optional).** Once `NEXT_PUBLIC_SITE_DOCS_URL` is set, the website's edge may
  answer `/help/` -> `301 https://docs.<domain>/guides/`, `/help/<slug>/` -> `301 https://docs.<domain>/guides/<slug>/`
  and `/<lang>/help/` -> `/<lang>/guides/` (Caddy: `redir /help/* https://docs.{$DOMAIN}/guides/{path.1}... 301`); the
  static forwarding pages cover any host that cannot.
- **CI.** `check` builds and unit-tests the docs through turbo (lint includes the i18n and RTL checks); the optional
  `docs-e2e` job runs Playwright with axe (light and dark, 1280 and 375 px) and search.

## Consequences

- One stack for the website and the docs; the docs copy a few small pieces of the website (theme toggle, language
  menu, static server) instead of a shared UI package: if a third static site appears, extract them.
- The Redoc bundle is 1.1 MB and the public contract 1.5 MB; the reference page loads them on demand only. Redoc
  renders the whole contract in the browser (a few seconds on a phone); the static operations list is the fast path.
- A few Redoc colours are fixed in its bundle; `globals.css` overrides them, partly by styled-component ids that are
  stable for the pinned 2.5.4 (the axe check of the docs e2e fails if an upgrade renames them).
- Redoc's dependencies (redoc pulls mobx, styled-components, core-js as peers) are installed but only the standalone
  bundle ships. `openapi-sampler` is pinned to 1.7.11 with a pnpm override until 1.7.12 is two weeks old.
- The founder chooses the docs subdomain with the domain (FOUNDER-TODO); until then the defaults are placeholders and
  every app keeps linking the website's `/help/` pages.
