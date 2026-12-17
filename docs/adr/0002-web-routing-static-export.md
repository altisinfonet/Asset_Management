# ADR-0002: Web routing under Next.js static export (query-string detail routes)

- Status: ACCEPTED (founder, 2026-11-18); proposed by the M1-WEB-10 spike, 2026-11-17
- Deciders: Claude (frontend), founder informed
- Relates to: architecture section 3 ("web as a Next.js static export"), technical validation item 6, backlog M1-WEB-10 / M1-WEB-01

## Context

The web app is a Next.js 16.4 App Router app built with `output: 'export'` and served as plain files (S3 + CloudFront in Cloud, the Caddy image in Self-hosted). There is no Node runtime, so no SSR, no `rewrites`/`redirects`/`headers`, no Proxy (middleware), no Server Actions, no cookies API and no default image optimisation. Detail pages (`/assets/<id>`) are the problem: the id is only known at runtime, and a static export can only emit pages for params known at build time.

Two options were evaluated:

- **A. Query-string detail routes**: every route is a real prerendered page; the id is a query parameter (`/assets/view?id=<uuid>`) read on the client with `useSearchParams()` inside `<Suspense>`.
- **B. Optional catch-all shell**: one page `app/[[...path]]/page.tsx` with `generateStaticParams` returning the empty path, a client-side router inside it, and the host serving that shell for every unknown path.

## Decision

**Option A: query-string detail routes**, plus a **404 fallback** at the edge for unknown paths, with a client-side resolver in `app/not-found.tsx` for QR deep links (`/s/<code>` redirects to `/assets/view?code=<code>`).

Rules applied by M1-WEB-01 and every later screen:

1. Detail and edit pages are fixed paths with a query string: `/assets/view?id=`, `/assets/edit?id=`, `/locations/view?id=`, and so on. Tab and drawer state also lives in the query string.
2. Finite, build-time-known sets (for example `/settings/[section]`) may use `generateStaticParams` with `dynamicParams = false`. Unbounded ids never do.
3. Pages that read `useSearchParams()` wrap the reader in `<Suspense>` (required for export; the fallback is what is prerendered).
4. `trailingSlash: true` (already configured): every page is `<route>/index.html`, which is the one layout both CloudFront (with a viewer-request function) and Caddy (`try_files`) can serve with no redirect rules.
5. QR labels encode `https://<host>/s/<code>`. That URL is permanent once printed, so the edge fallback described below is a hard requirement of every deployment, covered by the e2e suite.

## Evidence

Everything below was run in this repo (Chrome 157 driven by Playwright 1.65; `apps/web/e2e/routing.spec.ts`, 8 cases kept forever: direct load, hard reload, with and without trailing slash, missing id, client navigation + back + forward + reload, `/settings/<section>` direct load and reload, `/s/<code>` resolution, unknown path, unknown settings section).

| Target / fallback mode | Result |
|---|---|
| `next dev` | 8/8 pass |
| static `out/`, unknown paths served `404.html` with status 200 (CloudFront custom error response with 200, Caddy rewrite) | 8/8 pass |
| static `out/`, unknown paths served `404.html` with status **404** (plain static host, CloudFront with the response code left at 404) | 8/8 pass |
| static `out/` with Caddy-style `/dir` to `/dir/` 308 redirect (query string preserved) | 8/8 pass |
| static `out/`, unknown paths served **`index.html`** (what `serve -s` does) | 5/8: all query-string and prerendered routes pass; the 3 cases that depend on unknown paths (`/s/<code>`, unknown page, unknown settings section) fail, because the dashboard HTML is hydrated at a URL it was not rendered for |

`curl` against the static server: `/assets/view/?id=<uuid>` and `/assets/view?id=<uuid>` both return 200 with the prerendered `assets/view/index.html` (5629 B); `/settings/users` returns the prerendered settings page; `/s/AB12CD34` and `/no/such/page` return 200 with `404.html`; a missing `/_next/static/*.js` returns a real 404 (the SPA fallback must never answer asset requests).

Build note: on Windows, Next 16.4.6 writes the per-segment prefetch files (`__next.<segment>.__PAGE__.txt`) into nested directories instead of flat files, so the client's prefetch requests return 404 and Next silently falls back to a normal navigation. Pages, deep links and refresh are unaffected. Release builds come from Linux (CI, Docker), where the flat files are emitted; treat a Windows `out/` as a dev artefact. Verified and fixed for the servers we run in the amendment "Segment prefetch files" at the end of this ADR (2026-12-10).

Key conclusions:

- A query-string route needs **no fallback at all**: the path is a real file, so refresh, deep links and bookmarks work on any static host, in the same way in `next dev` and the export. This is the property that makes it the safer default.
- The only paths that need a fallback are the ones that can never be enumerated (QR codes, typos, old links). They are served `404.html`, which Next already exports from `app/not-found.tsx`. That page is a client component: it reads the real URL with `usePathname()` and redirects `/s/<code>`.
- The fallback target must be `404.html`, **not** `index.html`: serving the dashboard HTML at an arbitrary URL is not a supported hydration case (row 5 above).

### Option B evidence (rejected)

Reproduce with `spikes/web-routing/` (a catch-all page at `/spike/[[...path]]`, shell served for every `/spike/**` miss, real browser):

| Action | Observed |
|---|---|
| Deep link `/spike/assets/abc-123` | renders, but React logs **hydration error #418** on every load (the HTML was rendered for `/spike`, the URL is different) |
| `useParams()` | `{}` for every URL; only `usePathname()` carries the real path, so the app must run its own router (TanStack Router or similar) inside the shell |
| `<Link>` click and `router.push` to another id | Next requests the RSC payload (`/spike/assets/xyz-789/index.txt`, `__next._tree.txt`), gets **404**, and falls back to a **full page load** (every navigation re-downloads and re-hydrates the app) |
| reload, back | work (they are full loads), with the same #418 error in the console |

So the catch-all shell works only by giving up Next.js routing, prefetching and soft navigation, while still logging hydration errors, and it needs a shell-specific rewrite rule at each edge. The technical validation (item 6) flagged the same placeholder approach as fragile; the spike confirms it.

## Consequences

- Positive: refresh and deep links work identically in dev, in the export and on every host; no per-edge routing rules except the generic 404 fallback; Next prefetch and soft navigation keep working; routes stay type-checkable and lintable.
- Negative: URLs have a query string (`/assets/view?id=...`) instead of a path. Mitigation: the app exposes helpers (`routes.assetView(id)`) so URLs are built in one place, and a path-style URL can be added later at the edge without touching the app.
- A CI check (`apps/web/scripts/check-static-export.mjs`, wired into `pnpm build`, unit-tested) fails the web build on: `proxy`/`middleware` files, `rewrites`/`redirects`/`headers` in the production config (the dev-only `/v1` proxy is evaluated in the development phase and allowed), `'use server'`, `next/headers`, `next/server`, route handlers other than GET with `dynamic = 'force-static'`, dynamic segments without `generateStaticParams` (or with `dynamicParams = true`), and `next/image` without `images.unoptimized` or a custom loader. After the build it also asserts `out/index.html` and `out/404.html` exist and that the build emitted no user redirects/rewrites/headers or middleware bundle.

## Edge requirements (for M4 Caddy and M6 CloudFront)

Both edges must: serve `<route>/index.html` for `/route` and `/route/`; serve `404.html` for any other extension-less path; **never** apply that fallback to paths with a file extension (missing chunks must stay 404); cache `_next/static/*` immutable and HTML `no-cache`; set security headers themselves (Next cannot).

Caddy (self-hosted image; `/v1` stays a reverse proxy):

```caddyfile
{$SITE_ADDRESS} {
	root * /srv/web
	encode zstd gzip
	header {
		# apps/web/scripts/lib/security-headers.mjs is the single definition (SR-11, security review 2026-12)
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options nosniff
		X-Frame-Options DENY
		Referrer-Policy strict-origin-when-cross-origin
		Permissions-Policy `camera=(self), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com" "https://buy.paddle.com" "https://sandbox-buy.paddle.com")`
		Cross-Origin-Opener-Policy same-origin-allow-popups
		Cross-Origin-Resource-Policy same-origin
		Origin-Agent-Cluster ?1
		X-Permitted-Cross-Domain-Policies none
		# webCsp({ defaultSrc: false, https: true, filesOrigins: [<files origin>] }) (SR-16, amendment 2026-12-17):
		# no default-src and no script-src here; every page's own <meta> CSP (written by `pnpm build`) sets script-src
		Content-Security-Policy "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: {$FILES_ORIGIN} https://cdn.razorpay.com https://cdn.paddle.com; font-src 'self'; connect-src 'self' {$FILES_ORIGIN} https://api.razorpay.com https://lumberjack.razorpay.com https://sdk.cashfree.com https://api.cashfree.com https://sandbox.cashfree.com https://*.paddle.com; media-src 'self' blob:; worker-src 'self'; frame-src https://api.razorpay.com https://buy.paddle.com https://sandbox-buy.paddle.com; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self' https://sandbox.cashfree.com https://api.cashfree.com https://*.payu.in; frame-ancestors 'none'; upgrade-insecure-requests"
	}
	@static path /_next/static/*
	header @static Cache-Control "public, max-age=31536000, immutable"
	handle /v1/* {
		reverse_proxy api:3000
	}
	handle {
		# Only for an export built on Windows (nested segment-prefetch files, see the amendment "Segment prefetch
		# files"). `not file` makes it a no-op for the flat files of a Linux build, which is what ships: delete these
		# lines when the image is only ever built on Linux.
		@flatseg {
			path_regexp ^(.*/__next\.[^/.]+)\.([^/]+\.txt)$
			not file
		}
		uri @flatseg path_regexp ^(.*/__next\.[^/.]+)\.([^/]+\.txt)$ $1/$2
		@moreseg path_regexp ^(.*/__next\.[^/]+/(?:[^/]+/)*[^/.]+)\.([^/]+\.txt)$
		uri @moreseg path_regexp ^(.*/__next\.[^/]+/(?:[^/]+/)*[^/.]+)\.([^/]+\.txt)$ $1/$2
		uri @moreseg path_regexp ^(.*/__next\.[^/]+/(?:[^/]+/)*[^/.]+)\.([^/]+\.txt)$ $1/$2
		uri @moreseg path_regexp ^(.*/__next\.[^/]+/(?:[^/]+/)*[^/.]+)\.([^/]+\.txt)$ $1/$2
		uri @moreseg path_regexp ^(.*/__next\.[^/]+/(?:[^/]+/)*[^/.]+)\.([^/]+\.txt)$ $1/$2
		try_files {path} {path}/index.html
		file_server
	}
	handle_errors {
		@notfound expression {err.status_code} == 404
		handle @notfound {
			rewrite * /404.html
			file_server
		}
	}
}
```

(`handle_errors` keeps the 404 status; the browser still renders and hydrates the exported not-found page, verified by the "status 404" row above. Use `rewrite` plus status 200 instead if QR scans must not look like errors in access logs.)

**Redirects (security review 2026-12-16, INFO 1).** An edge that adds the trailing slash (`/dir` to `/dir/`, Caddy's `file_server`) must build the `Location` from the path **as received** (percent-encoded), never from the decoded path, and must refuse a path that decodes to a leading `//` or `/\`: `GET /%2Fevil.example%2F..%2Flogin` once gave `Location: //evil.example/../login/` from the local static server (`scripts/serve-static.mjs --redirect-slash`, fixed and tested in `src/lib/serve-static-redirect.test.ts`). Caddy's own redirect uses the request URI and was not affected; check any new edge function against that test's paths.

**The public website (`apps/site`, security review 2026-12-16, INFO 3).** Its edge sends the same kind of headers, defined once in `apps/site/scripts/lib/security-headers.mjs` and applied by its local static server (`src/lib/serve-static.test.ts`): `Strict-Transport-Security: max-age=31536000; includeSubDomains` (always at the production edge; the local server only behind `X-Forwarded-Proto: https`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin` and, since the amendment of 2026-12-17, an enforcing `Content-Security-Policy` (`default-src 'none'; script-src 'self'` plus the page's hashes; `connect-src 'self'` plus the API origin of the live prices; `style-src 'self'`; `img-src 'self' data:`; `frame-ancestors 'none'`; `base-uri 'none'`; `object-src 'none'`; `form-action 'self'`). The site has no forms and no frames.

CloudFront (S3 REST origin with OAC, `/v1/*` to the ALB):

- Viewer-request function on the default behaviour: if the URI ends with `/`, append `index.html`; else if the last path segment has no `.`, append `/index.html`. The query string is not part of the URI, so `?id=` is untouched.
- Custom error responses for 403 and 404 (S3 with OAC answers 403 for missing keys): response page path `/404.html`, **response code 404** (keeps missing chunks honest; 200 also works for pages, per the table, but would hide a broken chunk URL as an HTML document).
- Response-headers policy carries exactly the headers of `apps/web/scripts/lib/security-headers.mjs` (CSP with `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS, nosniff, referrer and permissions policy; SR-11) on every behaviour except `/v1/*` (the API sends its own); `_next/static/*` gets a long-cache behaviour, HTML behaviours use `no-cache`; old releases' hashed assets are retained so open tabs can still lazy-load chunks.

## Alternatives considered

- Catch-all shell with a client router: rejected (evidence above).
- `/assets/<id>` with a single placeholder page and an edge rewrite: not a documented Next pattern and `useParams()` returns the placeholder (technical validation item 6); also needs a per-edge rewrite.
- Hash routing (`/#/assets/<id>`): works everywhere but defeats Next routing and breaks QR/URL hygiene.
- Dropping `output: 'export'` for a Node server: contradicts architecture section 3 (no process to run in Cloud; identical bundle for Self-hosted).

## Amendment 2026-12-10: Segment prefetch files (404s on `__next.*.txt`)

**Symptom** (founder, `http://localhost:3001`, the production export behind `serve-static.mjs`): every visible link logged a failing request, for example
`GET /settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt?_rsc=...` -> 404 `text/plain` (also `__next.!KGFwcCk.assets.__PAGE__.txt`, `.locations.`, `.people.` and so on). Pages and navigation still worked: Next falls back to a normal navigation when a prefetch misses.

**Contract.** Under `output: 'export'` the client router cannot send the `Next-Router-Segment-Prefetch` header (a static host ignores it), so it encodes the segment path in the URL: segment path `/!KGFwcCk/settings/$d$section/__PAGE__` is requested as `<route dir>/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt` (`convertSegmentPathToStaticExportFilename` in `next/dist/shared/lib/segment-cache/segment-value-encoding.js`; `addSegmentPathToUrlInOutputExportMode` in `.../segment-cache/cache.js`). The content type is deliberately not checked in export mode (any 2xx body is decoded as a Flight payload), so `text/plain` is correct and no `x-nextjs-*`, `Vary` or `text/x-component` header is needed. A segment key never contains `.` (`!` + base64url for anything unusual), so `.` is a lossless separator; `!KGFwcCk` is the encoded route group `(app)`.

**Root cause.** The Windows build of Next 16.4.6 (Turbopack) writes only the first segment into the file name and nests the rest: `<route dir>/__next.!KGFwcCk/settings/$d$section/__PAGE__.txt` (single-segment files such as `__next._tree.txt`, `__next._full.txt` and `index.txt` stay flat). The Linux build writes the flat names the client asks for. Verified 2026-12-10 by building the same commit both ways (`docker build -f apps/web/Dockerfile --target build`, Linux: `out/settings/fields/__next.!KGFwcCk.settings.$d$section.__PAGE__.txt`; Windows: nested). Nothing in the configuration can change it.

| Serving path | Before | Why |
|---|---|---|
| `next dev` (compose `web` profile, `pnpm dev`, `dev:mock`) | not affected | the dev server is not an export: the client sends segment requests as headers, and in dev no `__next.*.txt` request is made at all (0 requests, 0 header prefetches seen with Playwright on `/settings/plan`). A hand-made request for the flat name gets Next's own 404 page, which the client never sends |
| `scripts/serve-static.mjs` with a Windows `out/` or `out-mock/` (the founder's `:3001`, the checklist runs, e2e, e2e-real on Windows) | **404 `text/plain`** on every multi-segment name | the file exists only nested; the server looked for the flat name only. Reproduced on the mock build |
| `serve-static.mjs` / Caddy / CloudFront with a Linux export (CI, Docker, the release build) | not affected | the flat files exist (`docker cp` of the Linux `out/`, 61 flat multi-segment files in the whole export, and Caddy answers 200 for the ones tried) |
| Caddy or CloudFront with a Windows export | would 404 like the static server | same layout; a build uploaded from a Windows machine is the only way to get here |

**Options evaluated.**

1. Next config: `next.config` has no option to flatten the output or to turn per-segment prefetching off for a static export in 16.4.6 (checked `config-shared.d.ts` and the bundled docs; `experimental.prefetchInlining` only decides how much is inlined into the route tree file). `<Link prefetch={false}>` everywhere would silence the requests but gives up prefetching, which is a product regression for a log cosmetic. Rejected.
2. Rewrite at every edge unconditionally: wrong for the Linux export that ships (it would send existing flat files to paths that do not exist). Rejected.
3. **Chosen:** the flat name stays the contract (it is what Next emits on Linux, and what a future Next fix on Windows will emit); servers that may serve a Windows export map the flat name to the nested file **only when the flat file does not exist**, so both layouts work and a missing segment file is still a real 404 (never the SPA shell).

**Decision.**

- **One mapping**, `segmentPrefetchNestedPath` in `apps/web/scripts/lib/segment-prefetch.mjs`: a path ending `/__next.<seg1>.<seg2>...<segN>.txt` (N >= 2, no empty segment) resolves to `<dir>/__next.<seg1>/<seg2>/.../<segN>.txt`; anything with `.`/`..` segments, a backslash, NUL or a relative path is refused (`null`). Unit tests: `src/lib/segment-prefetch.test.ts` (`$d$section`, the `!KGFwcCk` route group, parentheses, `@slot`, trailing slash, query string, percent-encoding, traversal).
- **`scripts/serve-static.mjs`** applies it for any file-extension request whose flat file is missing and serves the nested file as `text/plain` (also used by e2e, e2e-real, the M-checklist runs and the founder's `:3001`). The root-escape check is now `absRoot + path.sep` (a sibling directory sharing the root's name prefix no longer passes).
- **Caddyfile** (above): the `@flatseg`/`@moreseg` rules do the same mapping with `uri path_regexp`, guarded by `not file` so a flat (Linux) export is left alone; up to 6 segments (this app's deepest is 5; add one `uri @moreseg ...` line per extra level). Verified with `caddy:2-alpine` against both a nested (Windows) and a flat (Linux) export: every multi-segment name 200, `__next._tree.txt` 200, a missing segment 404.
- **CloudFront (M6-INF-03).** The production pipeline builds on Linux (M6-INF-04: `docker build --target build`), so **no function is needed** and none must be added unconditionally: a viewer-request function cannot test whether an S3 key exists. If an export ever has to be published from a Windows build, either flatten it before upload or attach this function to the viewer-request event of the default behaviour (compose it with the `index.html` function of the "Edge requirements" above; it was checked against the same test vectors as the mapping):

  ```js
  function handler(event) {
    var request = event.request;
    var match = /^(.*\/)__next\.([^\/]+)\.txt$/.exec(request.uri);
    if (match) {
      var parts = match[2].split('.');
      if (parts.length > 1 && parts.indexOf('') === -1) {
        request.uri = match[1] + '__next.' + parts[0] + '/' + parts.slice(1).join('/') + '.txt';
      }
    }
    return request;
  }
  ```

  The query string (`?_rsc=`) is not part of `request.uri`. The `_next/static/*` rule, the 403/404 error responses and the cache policy are unchanged; these files are `no-cache` like the HTML.
- **Guard.** `pnpm build` (`check-static-export.mjs --built`) prints a note, without failing, when `out/` has the nested layout, so a Windows export is not uploaded by accident.
- **Tests.** `src/lib/segment-prefetch.test.ts` (mapping, layout detection, the server with a nested tree, a flat tree, a missing file and traversal) and `e2e/segment-prefetch.spec.ts` (loads `/settings/plan`, waits for the prefetches of the visible links, asserts no `__next.*.txt` response is anything but 200, then follows a prefetched link and checks the document was not reloaded; fails against the old server, skipped for `next dev`, which has nothing to check).

**Founder action.** Restart the process that serves `:3001` (`node apps/web/scripts/serve-static.mjs apps/web/out --port=3001 --proxy=http://localhost:3000`): no rebuild is needed, the existing `out/` is read as it is. The compose `web` container (`next dev`) never had the problem.

## Amendment 2026-12-17: an enforcing script policy (SR-16, ED-92)

The export's inline bootstrap scripts differ per page, so the script policy is written **into each page at build
time**: `pnpm build` (`apps/web/scripts/apply-csp.mjs`, shared code `scripts/lib/export-csp.mjs`; the website and the
docs have their own `apply-csp.mjs`) adds `<meta http-equiv="Content-Security-Policy" content="script-src 'self' ...
'sha256-...'">` after `<meta charset>` of every HTML file. The edge keeps sending everything else.

- **Our Node static server** (`scripts/serve-static.mjs`, the production image `apps/web/Dockerfile` target
  `runtime`, compose `web-static`): `default-src 'none'` plus every directive, and for an HTML page the page's meta
  directives merged into the header (one complete policy). A page without the meta gets no `script-src` (scripts
  blocked); other files get `script-src` without hashes. `--files-origin` / `--api-origin` add the files and API
  origins; `--csp-report=<file>` adds `report-uri /__csp-report` and logs every report (the e2e runs fail on one).
- **Caddy / CloudFront** cannot send per-page headers: they send the header of `webCsp({ defaultSrc: false })` (the
  Caddyfile above) and the page's meta adds `script-src`. Without `default-src` a directive that is not listed is
  open, so every fetch directive the app uses is listed explicitly.
- The meta tag must stay in the first 1 KB of the page (before any script): `apply-csp.mjs` puts it right after the
  charset (or first in `<head>` when there is none) and refuses a page without `<head>`.
- A change to an inline script (a new Next version, a new theme snippet) only needs a rebuild; there is no hash list
  to maintain by hand.
