#!/usr/bin/env node
// @ts-check
/**
 * Tiny static file server for the website's export (`out/`), for a local look and the Playwright suite. A copy of
 * apps/web/scripts/serve-static.mjs without the SPA fallback and the API proxy (the website has neither):
 *
 *   1. exact file                     /og.png                      -> out/og.png
 *   2. directory index                /pricing  /pricing/          -> out/pricing/index.html
 *   3. `.html` sibling                /pricing                     -> out/pricing.html
 *   4. flat segment-prefetch name     /a/__next.X.Y.txt            -> out/a/__next.X/Y.txt (the Windows export nests
 *      them; scripts/lib/segment-prefetch.mjs, ADR-0002 "Segment prefetch files")
 *   5. anything else                  -> out/404.html with status 404
 *
 * Every answer carries the security headers of lib/security-headers.mjs (review 2026-12-16, INFO 3), what the
 * production edge must send too (ADR 0002).
 *
 * The operator's logo and tab icon (Settings > Branding of the operator console) come from the API through this server
 * (scripts/lib/service-branding.mjs, ED-103): `BRANDING_API_URL`, else `--branding-api=URL`; empty = the built-in look.
 *
 * Usage: node scripts/serve-static.mjs [outDir] [--port=3005] [--branding-api=http://localhost:3000]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compress } from '../../../scripts/lib/compress.mjs';
import { CSP_REPORT_PATH, pageCsp, takeCspReport } from '../../../scripts/lib/export-csp.mjs';
import { noindexHeaders } from '../../../scripts/lib/noindex.mjs';
import { createServiceBranding } from '../../../scripts/lib/service-branding.mjs';
import { SITE_HSTS, SITE_SECURITY_HEADERS, siteCsp } from './lib/security-headers.mjs';
import { segmentPrefetchNestedPath } from './lib/segment-prefetch.mjs';

const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
});

/** @param {string} p */
async function isFile(p) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** A short plain-text answer that still carries the security headers. */
const plain = {
  ...SITE_SECURITY_HEADERS,
  'content-type': 'text/plain; charset=utf-8',
  'cache-control': 'no-store',
};

/**
 * @param {{
 *   root: string,
 *   cspReportLog?: string,
 *   noindex?: string,
 *   branding?: ReturnType<typeof createServiceBranding>,
 * }} options  cspReportLog: test runs only (see --csp-report); noindex: `true` = every answer tells search engines not to
 *   list it (scripts/lib/noindex.mjs)
 */
export function createStaticServer({ root, cspReportLog, branding, noindex }) {
  const absRoot = path.resolve(root);
  const robots = Object.entries(noindexHeaders(noindex));
  const server = createServer(async (req, res) => {
    for (const [name, value] of robots) res.setHeader(name, value);
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (cspReportLog && url.pathname === CSP_REPORT_PATH && req.method === 'POST') {
        takeCspReport(req, res, cspReportLog);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...plain, allow: 'GET, HEAD' }).end('method not allowed');
        return;
      }
      const https = req.headers['x-forwarded-proto'] === 'https';
      const pathname = decodeURIComponent(url.pathname);
      const target = path.join(absRoot, path.normalize(pathname).replace(/^([/\\])+/, ''));
      if (target !== absRoot && !target.startsWith(absRoot + path.sep)) {
        res.writeHead(403, plain).end('forbidden');
        return;
      }
      const brand = branding?.answer(pathname, req.headers['if-none-match']);
      if (brand) {
        res.writeHead(brand.status, {
          ...SITE_SECURITY_HEADERS,
          ...(https ? { 'strict-transport-security': SITE_HSTS } : {}),
          ...brand.headers,
        });
        res.end(req.method === 'HEAD' ? undefined : brand.body);
        return;
      }
      /** @type {string | undefined} */
      let file;
      if (path.extname(pathname) !== '') {
        if (await isFile(target)) file = target;
        else {
          const nested = segmentPrefetchNestedPath(pathname);
          const nestedFile = nested ? path.join(absRoot, nested) : undefined;
          if (nestedFile?.startsWith(absRoot + path.sep) && (await isFile(nestedFile)))
            file = nestedFile;
        }
      } else if (await isFile(path.join(target, 'index.html')))
        file = path.join(target, 'index.html');
      else if (await isFile(`${target}.html`)) file = `${target}.html`;

      const status = file ? 200 : 404;
      file ??= path.join(absRoot, '404.html');
      const content = await readFile(file);
      const html = path.extname(file) === '.html' ? content.toString('utf8') : null;
      const body = html !== null && branding ? branding.page(html) : content;
      // SR-16: the page's own script and fetch policy (its meta tag, written by `pnpm build`) joins the header
      const csp = pageCsp(
        siteCsp({ https, ...(cspReportLog ? { reportUri: CSP_REPORT_PATH } : {}) }),
        html,
        [['script-src', ["'self'"]]],
      );
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      const sent = await compress(req.headers['accept-encoding'], type, body);
      res.writeHead(status, {
        ...SITE_SECURITY_HEADERS,
        'content-security-policy': csp,
        // HSTS only when the request reached us over HTTPS (a TLS proxy in front says so); never on plain HTTP
        ...(https ? { 'strict-transport-security': SITE_HSTS } : {}),
        'content-type': type,
        ...sent.headers,
        'cache-control': file.includes(`${path.sep}_next${path.sep}static`)
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : sent.body);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500, plain);
      res.end('internal error');
    }
  });
  server.on('listening', () => branding?.start());
  server.on('close', () => branding?.stop());
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const root = args.find((a) => !a.startsWith('--')) ?? 'out';
  const port = Number(args.find((a) => a.startsWith('--port='))?.slice(7) ?? '3005');
  const cspReportLog = args.find((a) => a.startsWith('--csp-report='))?.slice(13) || undefined;
  const branding = createServiceBranding({
    apiUrl:
      process.env.BRANDING_API_URL ??
      args.find((a) => a.startsWith('--branding-api='))?.slice('--branding-api='.length),
    // test runs only: once a minute otherwise
    refreshMs:
      Number(args.find((a) => a.startsWith('--branding-refresh-ms='))?.slice(22)) || 60_000,
  });
  const server = createStaticServer({
    root,
    cspReportLog,
    branding,
    noindex: process.env.SEARCH_NOINDEX,
  });
  server.listen(port, () => {
    // --port=0 (tests): the free port the system chose
    const { port: chosen } = /** @type {import('node:net').AddressInfo} */ (server.address());
    console.log(`serving ${path.resolve(root)} on http://localhost:${chosen}`);
  });
}
