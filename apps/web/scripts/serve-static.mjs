#!/usr/bin/env node
// @ts-check
/**
 * Tiny static file server for the Next.js static export (`out/`), used by the routing e2e tests
 * and for local smoke checks. It reproduces what the production edges must do:
 *
 *   1. exact file                     /_next/static/a.js           -> out/_next/static/a.js
 *   2. directory index                /assets/view  /assets/view/  -> out/assets/view/index.html
 *   3. `.html` sibling                /assets/view                 -> out/assets/view.html
 *   4. SPA fallback for unknown paths /s/AB12CD                    -> out/404.html (status 200)
 *   5. flat segment-prefetch name     /a/__next.X.Y.Z.txt          -> out/a/__next.X/Y/Z.txt (a Windows export nests
 *      them; see scripts/lib/segment-prefetch.mjs and ADR-0002 "Segment prefetch files"). Tried only when the flat
 *      file does not exist, so an export that is already flat is served as is.
 *
 * Modes (CloudFront function, Caddy and `serve` differ slightly):
 *   --fallback=404      (default) unknown paths get the exported `404.html` (client resolves the URL)
 *   --fallback=index    unknown paths get `index.html` (what `serve -s` does)
 *   --fallback=none     unknown paths get `404.html` with status 404 (a plain static host)
 *   --redirect-slash    redirect `/dir` to `/dir/` like Caddy `file_server` (query string preserved)
 *   --proxy=URL         forward `/v1/*` to the API at URL (what the production edge does), so the page and the API
 *                       share one origin; used by the real-stack e2e suite and the web runtime image
 *   --files-origin=URL  origin(s) of the object storage's presigned URLs (photos, uploads), allowed by the CSP
 *                       (env WEB_FILES_ORIGIN; comma separated). Unset outside production: http://localhost:9000, the
 *                       compose MinIO. In production (NODE_ENV=production) unset means no files origin.
 *                       With --proxy the storage set in the operator console is added (ED-102, lib/files-origins.mjs).
 *   --api-origin=URL    an API origin other than this one, allowed by the CSP's connect-src (env WEB_API_ORIGIN)
 *   --error-origin=URL  the error tracker's origin (GlitchTip), allowed by the CSP's connect-src (env
 *                       WEB_ERROR_ORIGIN; by default the origin of NEXT_PUBLIC_SENTRY_DSN when that is set)
 *   --csp-report=FILE   test runs: adds `report-uri` to the CSP and appends every violation report to FILE
 *
 * Every answer carries lib/security-headers.mjs's headers; an HTML page's CSP also carries the page's own `script-src`
 * (the meta tag `pnpm build` wrote, SR-16). HSTS and `upgrade-insecure-requests` only when a TLS proxy in front says
 * the request came over HTTPS (`X-Forwarded-Proto: https`).
 *
 * Usage: node scripts/serve-static.mjs [outDir] [--port=4173] [--fallback=404|index|none] [--proxy=http://localhost:3000]
 */
import { createServer, request as httpRequest } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compress } from '../../../scripts/lib/compress.mjs';
import { CSP_REPORT_PATH, pageCsp, takeCspReport } from '../../../scripts/lib/export-csp.mjs';
import { noindexHeaders } from '../../../scripts/lib/noindex.mjs';
import {
  EDGE_HSTS,
  EDGE_SECURITY_HEADERS,
  WEB_META_DIRECTIVES,
  originList,
  webCsp,
} from './lib/security-headers.mjs';
import { followFilesOrigins } from './lib/files-origins.mjs';
import { segmentPrefetchNestedPath } from './lib/segment-prefetch.mjs';

const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
});

/** A short plain-text answer that still carries the security headers. */
const plain = {
  ...EDGE_SECURITY_HEADERS,
  'content-type': 'text/plain; charset=utf-8',
  // error answers are never stored (ZAP 10049, AUDIT B.119)
  'cache-control': 'no-store',
};

/** @param {string} p */
async function isFile(p) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {{
 *   root: string,
 *   fallback?: '404' | 'index' | 'none',
 *   redirectSlash?: boolean,
 *   proxy?: string,
 *   filesOrigins?: readonly string[] | (() => readonly string[]),
 *   apiOrigins?: readonly string[],
 *   errorOrigins?: readonly string[],
 *   cspReportLog?: string,
 *   noindex?: string,
 * }} options  noindex: `true` = every answer tells search engines not to list it (scripts/lib/noindex.mjs)
 */
export function createStaticServer({
  root,
  fallback = '404',
  redirectSlash = false,
  proxy,
  filesOrigins = [],
  apiOrigins = [],
  errorOrigins = [],
  cspReportLog,
  noindex,
}) {
  const absRoot = path.resolve(root);
  const upstream = proxy ? new URL(proxy) : undefined;
  const robots = Object.entries(noindexHeaders(noindex));

  return createServer(async (req, res) => {
    for (const [name, value] of robots) res.setHeader(name, value);
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (upstream && (url.pathname === '/v1' || url.pathname.startsWith('/v1/'))) {
        forward(upstream, req, res);
        return;
      }
      if (cspReportLog && url.pathname === CSP_REPORT_PATH && req.method === 'POST') {
        takeCspReport(req, res, cspReportLog);
        return;
      }
      // a static export answers reads only (AUDIT B.119: a POST to a page got the page)
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...plain, allow: 'GET, HEAD' }).end('method not allowed');
        return;
      }
      const https = req.headers['x-forwarded-proto'] === 'https';
      const pathname = decodeURIComponent(url.pathname);
      // Independent security review 2026-12-16 (INFO 1): a path that decodes to `//host...` or `/\host...` is never
      // ours (it was an open redirect through --redirect-slash: `Location: //evil.example/...`).
      if (/^[/\\]{2}/.test(pathname) || /^[/\\]{2}/.test(url.pathname)) {
        res.writeHead(400, plain).end('bad request');
        return;
      }
      const rel = path.normalize(pathname).replace(/^([/\\])+/, '');
      const target = path.join(absRoot, rel);
      if (target !== absRoot && !target.startsWith(absRoot + path.sep)) {
        res.writeHead(403, plain).end('forbidden');
        return;
      }

      /** @type {string | undefined} */
      let file;
      const hasExt = path.extname(pathname) !== '';
      if (hasExt && (await isFile(target))) file = target;
      else if (hasExt) {
        const nested = segmentPrefetchNestedPath(pathname);
        const nestedFile = nested ? path.join(absRoot, nested) : undefined;
        if (nestedFile?.startsWith(absRoot + path.sep) && (await isFile(nestedFile))) {
          file = nestedFile;
        }
      } else {
        const dirIndex = path.join(target, 'index.html');
        if (await isFile(dirIndex)) {
          if (redirectSlash && !pathname.endsWith('/')) {
            // the path as it came, still percent-encoded: a decoded `%2F` or `%5C` never becomes a separator
            res
              .writeHead(308, {
                ...EDGE_SECURITY_HEADERS,
                location: `${url.pathname}/${url.search}`,
              })
              .end();
            return;
          }
          file = dirIndex;
        } else if (await isFile(`${target}.html`)) {
          file = `${target}.html`;
        }
      }

      let status = 200;
      if (!file) {
        if (hasExt) {
          // A missing asset is a real 404, never the SPA shell (would hide broken chunk URLs).
          res.writeHead(404, plain).end('not found');
          return;
        }
        file = path.join(absRoot, fallback === 'index' ? 'index.html' : '404.html');
        status = fallback === 'none' ? 404 : 200;
      }

      const body = await readFile(file);
      const html = path.extname(file) === '.html' ? body.toString('utf8') : null;
      // The mock build's service worker (out-mock/ only; `pnpm build` fails on mock code) passes the page's requests
      // through with its own fetch, which a worker's own policy governs: the page's policy already decided them.
      const mockWorker = path.basename(file) === 'mockServiceWorker.js';
      const csp = mockWorker
        ? "default-src 'none'; connect-src *"
        : pageCsp(
            webCsp({
              filesOrigins: typeof filesOrigins === 'function' ? filesOrigins() : filesOrigins,
              apiOrigins,
              errorOrigins,
              https,
              ...(cspReportLog ? { reportUri: CSP_REPORT_PATH } : {}),
            }),
            html,
            WEB_META_DIRECTIVES,
          );
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      const sent = await compress(req.headers['accept-encoding'], type, body);
      res.writeHead(status, {
        ...EDGE_SECURITY_HEADERS,
        'content-security-policy': csp,
        ...(https ? { 'strict-transport-security': EDGE_HSTS } : {}),
        'content-type': type,
        ...sent.headers,
        'cache-control': file.includes(`${path.sep}_next${path.sep}static`)
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : sent.body);
    } catch (err) {
      // the cause stays in the server's log, never in the answer (AUDIT B.119)
      console.error(err);
      if (!res.headersSent) {
        res.writeHead(500, plain);
      }
      res.end('internal error');
    }
  });
}

/**
 * Streams the request to the API and the answer back untouched (status, headers incl. Set-Cookie,
 * body). `host` is rewritten to the upstream's, `x-forwarded-*` tell the API what the browser used.
 * @param {URL} upstream
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {number} [attempt]
 */
function forward(upstream, req, res, attempt = 1) {
  // AT-032: a fresh connection per request (`agent: false`): Node's default agent keeps idle sockets
  // alive, and one the API has just closed failed the first request of a hard reload with the 502
  // below. A GET or HEAD (no body, safe to repeat) whose connection fails before any answer is tried
  // once more after a short pause (the API restarting); anything else is never sent twice.
  const bodiless = req.method === 'GET' || req.method === 'HEAD';
  const retryable = bodiless && attempt === 1;
  const proxied = httpRequest(
    {
      hostname: upstream.hostname,
      port: upstream.port || 80,
      method: req.method,
      path: req.url,
      agent: false,
      headers: {
        ...req.headers,
        host: upstream.host,
        'x-forwarded-host': req.headers.host ?? '',
        // behind a TLS proxy (the production edge) the browser's scheme is what that proxy says
        'x-forwarded-proto': req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http',
      },
    },
    (upstreamRes) => {
      // the API leaves HSTS to the TLS edge (a LAN install on plain HTTP must not pin it): behind HTTPS, add it
      const https = req.headers['x-forwarded-proto'] === 'https';
      res.writeHead(
        upstreamRes.statusCode ?? 502,
        https
          ? { ...upstreamRes.headers, 'strict-transport-security': EDGE_HSTS }
          : upstreamRes.headers,
      );
      upstreamRes.pipe(res);
    },
  );
  proxied.on('error', (err) => {
    if (retryable && !res.headersSent && !res.destroyed) {
      setTimeout(() => forward(upstream, req, res, attempt + 1), 200);
      return;
    }
    // the cause (an internal address) goes to the log only (AUDIT B.119)
    console.error(`API unreachable: ${err.message}`);
    if (!res.headersSent) res.writeHead(502, plain);
    res.end('API unreachable');
  });
  if (bodiless) proxied.end();
  else req.pipe(proxied);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (/** @type {string} */ name, /** @type {string} */ dflt) =>
    args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;
  const root = args.find((a) => !a.startsWith('--')) ?? 'out';
  const port = Number(flag('port', process.env.PORT ?? '4173'));
  const fallback = /** @type {'404' | 'index' | 'none'} */ (flag('fallback', '404'));
  const proxy = flag('proxy', process.env.API_PROXY_URL ?? '') || undefined;
  const production = process.env.NODE_ENV === 'production';
  // outside production the compose MinIO (docker-compose.yml S3_PUBLIC_ENDPOINT default) is the files origin
  const filesOrigins = originList(
    flag(
      'files-origin',
      process.env.WEB_FILES_ORIGIN ?? (production ? '' : 'http://localhost:9000'),
    ),
  );
  const apiOrigins = originList(flag('api-origin', process.env.WEB_API_ORIGIN ?? ''));
  // the DSN's own origin (scheme, host, port): the key in its user part is not part of an origin
  const errorOrigins = originList(
    flag(
      'error-origin',
      process.env.WEB_ERROR_ORIGIN ??
        (process.env.NEXT_PUBLIC_SENTRY_DSN
          ? new URL(process.env.NEXT_PUBLIC_SENTRY_DSN).origin
          : ''),
    ),
  );
  const cspReportLog = flag('csp-report', '') || undefined;
  const followed = proxy ? followFilesOrigins({ api: proxy, fixed: filesOrigins }) : undefined;
  const server = createStaticServer({
    root,
    fallback,
    redirectSlash: args.includes('--redirect-slash'),
    proxy,
    filesOrigins: followed ? followed.current : filesOrigins,
    apiOrigins,
    errorOrigins,
    cspReportLog,
    noindex: process.env.SEARCH_NOINDEX,
  });
  server.listen(port, () => {
    console.log(
      `serving ${path.resolve(root)} on http://localhost:${port} (fallback=${fallback}${proxy ? `, /v1 -> ${proxy}` : ''}; ` +
        `files origin ${filesOrigins.join(' ') || 'none'}${cspReportLog ? `; CSP reports to ${cspReportLog}` : ''})`,
    );
  });
  // the runtime image runs this as PID 1: stop at once on `docker stop`
  for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT'])) {
    process.on(signal, () => {
      followed?.stop();
      server.closeAllConnections();
      server.close(() => process.exit(0));
    });
  }
}
