// @ts-check
/**
 * Content Security Policy for the three Next.js static exports (apps/web, apps/site, apps/docs; SR-16, AUDIT B.119,
 * ADR 0002 amendment "Script policy").
 *
 * The problem: every exported page carries a few INLINE bootstrap scripts (the theme snippet, Turbopack's chunk list
 * and the React Server Components payload `self.__next_f.push(...)`), and the payload differs per page. A policy
 * without `'unsafe-inline'` must therefore name each page's own scripts by their SHA-256 hash, and the hashes can
 * only be known after `next build`.
 *
 * The answer, in two places that always agree:
 *
 *   1. At build time `applyExportCsp` hashes every inline script of every HTML file and writes a
 *      `<meta http-equiv="Content-Security-Policy">` into the page with its `script-src` (and any other directive the
 *      app knows at build time). Any host that serves the export, even one that cannot send per-page headers, then
 *      enforces the script policy.
 *   2. The static servers (each app's `scripts/serve-static.mjs`, also the web runtime image) read that meta tag from
 *      the page they send and put the same directives into the `Content-Security-Policy` HEADER, together with what a
 *      meta tag cannot carry (`frame-ancestors`, `report-uri`) and what is only known at run time (the files origin).
 *      `pageCsp` does the merge; a directive the header already defines is never weakened by the meta tag.
 *
 * Both policies are enforced together by the browser (a request must pass each), so the meta tag never loosens the
 * header. Nothing here needs `'unsafe-inline'` or `'unsafe-eval'` for scripts.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** @typedef {Array<[string, string[]]>} Directives  ordered `[name, sources]` pairs */

/**
 * Directives a `<meta>` policy cannot carry (the browser ignores them there and logs a warning).
 * @type {ReadonlySet<string>}
 */
export const HEADER_ONLY_DIRECTIVES = new Set([
  'frame-ancestors',
  'report-uri',
  'report-to',
  'sandbox',
]);

/**
 * @param {string} policy
 * @returns {Directives}
 */
export function parseCsp(policy) {
  /** @type {Directives} */
  const out = [];
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    const key = name.toLowerCase();
    // the first occurrence of a directive wins (what browsers do)
    if (!out.some(([n]) => n === key)) out.push([key, sources]);
  }
  return out;
}

/**
 * @param {Directives} directives
 * @returns {string}
 */
export function serializeCsp(directives) {
  return directives
    .map(([name, sources]) => (sources.length > 0 ? `${name} ${sources.join(' ')}` : name))
    .join('; ');
}

/** Inline `<script>` elements (no `src`), with their raw text. */
const INLINE_SCRIPT = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
/** The `type` attribute of a script element. */
const TYPE_ATTR = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
/** Script types the browser runs; any other `type` (JSON, JSON-LD, templates) is data and needs no hash. */
const RUNNABLE_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
]);

/** @param {string} attrs */
function isRunnable(attrs) {
  const type = TYPE_ATTR.exec(attrs);
  if (!type) return true;
  return RUNNABLE_TYPES.has((type[1] ?? type[2] ?? type[3] ?? '').trim().toLowerCase());
}

/**
 * The CSP source expression of every inline script the browser would run, in page order, without repeats.
 * The hash is over the element's text exactly as written (a script is raw text: no entity decoding), in UTF-8.
 * @param {string} html
 * @returns {string[]}
 */
export function inlineScriptHashes(html) {
  /** @type {string[]} */
  const hashes = [];
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    const attrs = match[1] ?? '';
    const text = match[2] ?? '';
    if (/\bsrc\s*=/i.test(attrs) || text.length === 0 || !isRunnable(attrs)) continue;
    const source = `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
    if (!hashes.includes(source)) hashes.push(source);
  }
  return hashes;
}

const META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i;

/**
 * The policy of the page's CSP meta tag, or null.
 * @param {string} html
 * @returns {string | null}
 */
export function readCspMeta(html) {
  return META.exec(html)?.[1] ?? null;
}

/**
 * The page with its CSP meta tag set to `policy` (replacing an earlier one): right after `<meta charset>` (which must
 * stay in the first 1024 bytes), before any script, preload or stylesheet, since a meta policy only governs what
 * comes after it.
 * @param {string} html
 * @param {string} policy
 * @returns {string}
 */
export function withCspMeta(html, policy) {
  if (/["<>]/.test(policy)) throw new Error('A CSP must not contain ", < or >');
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy}"/>`;
  if (META.test(html)) return html.replace(META, tag);
  const charset = /<meta\s+charSet="[^"]*"\s*\/?>/i.exec(html);
  if (charset) {
    const at = charset.index + charset[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  const head = /<head\b[^>]*>/i.exec(html);
  if (!head) throw new Error('The page has no <head>');
  const at = head.index + head[0].length;
  return html.slice(0, at) + tag + html.slice(at);
}

/**
 * The page's own meta policy: `directives` as given, with the page's inline-script hashes appended to `script-src`.
 * @param {string} html
 * @param {Directives} directives
 * @returns {string}
 */
export function metaPolicyFor(html, directives) {
  const hashes = inlineScriptHashes(html);
  return serializeCsp(
    directives.map(([name, sources]) =>
      name === 'script-src' ? [name, [...sources, ...hashes]] : [name, sources],
    ),
  );
}

/** @param {string} dir @returns {string[]} */
function htmlFiles(dir) {
  /** @type {string[]} */
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files.push(...htmlFiles(p));
    else if (name.endsWith('.html')) files.push(p);
  }
  return files;
}

/**
 * Writes the CSP meta tag into every HTML file of an export (idempotent: a second run replaces the tag).
 * `directives` must contain `script-src` and nothing a meta tag cannot carry.
 * @param {string} outDir
 * @param {Directives} directives
 * @returns {{ pages: number, inlineScripts: number }}
 */
export function applyExportCsp(outDir, directives) {
  if (!directives.some(([name]) => name === 'script-src')) {
    throw new Error('The meta policy needs a script-src');
  }
  for (const [name] of directives) {
    if (HEADER_ONLY_DIRECTIVES.has(name)) throw new Error(`${name} cannot be set by a meta tag`);
  }
  let pages = 0;
  let inlineScripts = 0;
  for (const file of htmlFiles(outDir)) {
    const html = readFileSync(file, 'utf8');
    inlineScripts += inlineScriptHashes(html).length;
    writeFileSync(file, withCspMeta(html, metaPolicyFor(html, directives)));
    pages += 1;
  }
  return { pages, inlineScripts };
}

/**
 * The header policy for one response: `header` plus every directive of the page's meta policy that the header does
 * not define. The servers' headers start with `default-src 'none'` and leave `script-src` to the page, so an HTML page
 * without the meta tag runs no script at all (fails closed). Any other file gets `fallback` instead (the app's script
 * sources without hashes): a script file the page starts as a worker runs under the policy of its own response
 * (Pagefind's search worker compiles WebAssembly), while an SVG or text file opened directly runs no inline script.
 * @param {string} header
 * @param {string | null} page  the HTML text, or null for any other file
 * @param {Directives} [fallback]  the directives for a response that is not an HTML page
 * @returns {string}
 */
export function pageCsp(header, page, fallback = []) {
  const meta = page === null ? null : readCspMeta(page);
  const own = meta ? parseCsp(meta) : page === null ? fallback : [];
  if (own.length === 0) return header;
  const base = parseCsp(header);
  const extra = own.filter(([name]) => !base.some(([n]) => n === name));
  // after default-src, so the header reads default-src, script-src, ...
  const [first, ...rest] = base;
  return serializeCsp(
    first?.[0] === 'default-src' ? [first, ...extra, ...rest] : [...extra, ...base],
  );
}

/** Where the test servers take violation reports (`report-uri`), never in production. */
export const CSP_REPORT_PATH = '/__csp-report';

/**
 * Takes a browser's CSP violation report (`application/csp-report` or `application/reports+json`) and appends it as
 * one JSON line to `logFile`; used only by the e2e runs (`--csp-report=FILE`), which fail when the file is not empty.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {string} logFile
 */
export function takeCspReport(req, res, logFile) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  req.on('data', (/** @type {Buffer} */ chunk) => {
    size += chunk.length;
    if (size <= 64 * 1024) chunks.push(chunk);
  });
  req.on('end', () => {
    const text = Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\s*\n\s*/g, ' ');
    appendFileSync(logFile, `${text}\n`);
    console.error(`CSP violation: ${text}`);
    res.writeHead(204).end();
  });
}
