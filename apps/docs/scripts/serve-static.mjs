#!/usr/bin/env node
// @ts-check
/**
 * Tiny static file server for the documentation site's export (`out/`), for a local look and the Playwright suite: the
 * website's server (apps/site/scripts/serve-static.mjs) with the docs' port, the search index's file types and the
 * docs' headers:
 *
 *   1. exact file                     /icon.svg                    -> out/icon.svg
 *   2. directory index                /pricing  /pricing/          -> out/pricing/index.html
 *   3. `.html` sibling                /pricing                     -> out/pricing.html
 *   4. flat segment-prefetch name     /a/__next.X.Y.txt            -> out/a/__next.X/Y.txt (the Windows export nests
 *      them; scripts/lib/segment-prefetch.mjs, ADR-0002 "Segment prefetch files")
 *   5. anything else                  -> out/404.html with status 404
 *
 * Every answer carries the security headers of lib/security-headers.mjs, what the production edge must send too
 * (ADR 0013, docs/engineering/deployment notes).
 *
 * Usage: node scripts/serve-static.mjs [outDir] [--port=3006]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_REPORT_PATH, pageCsp, takeCspReport } from '../../../scripts/lib/export-csp.mjs';
import {
  DOCS_HSTS,
  DOCS_META_DIRECTIVES,
  DOCS_SECURITY_HEADERS,
  docsCsp,
} from './lib/security-headers.mjs';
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
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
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
  ...DOCS_SECURITY_HEADERS,
  'content-type': 'text/plain; charset=utf-8',
  'cache-control': 'no-store',
};

/** @param {{ root: string, cspReportLog?: string }} options  cspReportLog: test runs only (see --csp-report) */
export function createStaticServer({ root, cspReportLog }) {
  const absRoot = path.resolve(root);
  return createServer(async (req, res) => {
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
      const body = await readFile(file);
      // SR-16: the page's own script policy (its meta tag, written by `pnpm build`) joins the header
      const csp = pageCsp(
        docsCsp({ https, ...(cspReportLog ? { reportUri: CSP_REPORT_PATH } : {}) }),
        path.extname(file) === '.html' ? body.toString('utf8') : null,
        DOCS_META_DIRECTIVES,
      );
      res.writeHead(status, {
        ...DOCS_SECURITY_HEADERS,
        'content-security-policy': csp,
        // HSTS only when the request reached us over HTTPS (a TLS proxy in front says so); never on plain HTTP
        ...(https ? { 'strict-transport-security': DOCS_HSTS } : {}),
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'cache-control':
          file.includes(`${path.sep}_next${path.sep}static`) ||
          file.includes(`${path.sep}pagefind${path.sep}fragment`)
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500, plain);
      res.end('internal error');
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const root = args.find((a) => !a.startsWith('--')) ?? 'out';
  const port = Number(args.find((a) => a.startsWith('--port='))?.slice(7) ?? '3006');
  const cspReportLog = args.find((a) => a.startsWith('--csp-report='))?.slice(13) || undefined;
  createStaticServer({ root, cspReportLog }).listen(port, () => {
    console.log(`serving ${path.resolve(root)} on http://localhost:${port}`);
  });
}
