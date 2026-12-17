// @ts-check
/**
 * The security headers every edge that serves the documentation site's static export must send (ADR 0013): the
 * website's rules (apps/site/scripts/lib/security-headers.mjs). The static server (`scripts/serve-static.mjs`, used by
 * the Playwright suite) applies them; the production edge copies them.
 *
 * The docs make no call to the API: the API reference is rendered from the site's own copy of the contract
 * (`/downloads/openapi.json`) and has no "Try it" panel, so the API needs no CORS for the docs' origin.
 *
 * SR-16 (AUDIT B.119): a full Content Security Policy. `pnpm build` writes each page's `script-src` into the page
 * (`scripts/apply-csp.mjs`): `'self'`, the SHA-256 hashes of the page's inline bootstrap scripts, and
 * `'wasm-unsafe-eval'` for the search (Pagefind compiles its WebAssembly module, served from this origin). The static
 * server copies it into the header; everything else falls back to `default-src 'none'`. The API reference (Redoc,
 * served from this origin) styles itself with `<style>` elements it writes at run time and runs its search in a
 * worker made from a `blob:` URL, hence `style-src 'unsafe-inline'` and `worker-src blob:`.
 */
import { serializeCsp } from '../../../../scripts/lib/export-csp.mjs';

/**
 * The page's own policy (the page's inline-script hashes are appended to `script-src` at build time).
 * @type {Array<[string, string[]]>}
 */
export const DOCS_META_DIRECTIVES = [['script-src', ["'self'", "'wasm-unsafe-eval'"]]];

/**
 * The header policy without the page's own directives (see `pageCsp` in scripts/lib/export-csp.mjs).
 * @param {{ https?: boolean, reportUri?: string, defaultSrc?: boolean }} [options]
 *   defaultSrc: false for an edge that cannot send per-page headers (ADR 0002): scripts are left to the page's meta tag.
 */
export function docsCsp({ https = false, reportUri, defaultSrc = true } = {}) {
  /** @type {Array<[string, string[]]>} */
  const directives = [
    ...(defaultSrc ? [/** @type {[string, string[]]} */ (['default-src', ["'none'"]])] : []),
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // Redoc's sidebar shows its maker's logo from cdn.redoc.ly (an image only; hidden by Redoc when it cannot load)
    ['img-src', ["'self'", 'data:', 'https://cdn.redoc.ly']],
    ['font-src', ["'self'"]],
    ['connect-src', ["'self'"]],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'none'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'none'"]],
  ];
  if (https) directives.push(['upgrade-insecure-requests', []]);
  if (reportUri) directives.push(['report-uri', [reportUri]]);
  return serializeCsp(directives);
}

/** The policy of a plain local run (HTTP). */
export const DOCS_CSP = docsCsp();

/** @type {Readonly<Record<string, string>>} */
export const DOCS_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': DOCS_CSP,
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'origin-agent-cluster': '?1',
  'x-permitted-cross-domain-policies': 'none',
});

/** HSTS: sent only over HTTPS (never from a plain-HTTP local server); the production edge sends it always. */
export const DOCS_HSTS = 'max-age=31536000; includeSubDomains';
