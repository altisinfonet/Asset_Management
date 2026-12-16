// @ts-check
/**
 * The security headers every edge that serves the documentation site's static export must send (ADR 0013): the
 * website's rules (apps/site/scripts/lib/security-headers.mjs). The local static server (`scripts/serve-static.mjs`,
 * used by the Playwright suite) applies them; the production edge copies them.
 *
 * The docs make no call to the API: the API reference is rendered from the site's own copy of the contract
 * (`/downloads/openapi.json`) and has no "Try it" panel, so the API needs no CORS for the docs' origin. Search
 * (Pagefind) loads its index and a WebAssembly module from this origin; a later `script-src` must allow
 * `'wasm-unsafe-eval'`. Like the website, a script policy is deferred (the export emits inline bootstrap scripts).
 */
export const DOCS_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'self'",
].join('; ');

/** @type {Readonly<Record<string, string>>} */
export const DOCS_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': DOCS_CSP,
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
});

/** HSTS: sent only over HTTPS (never from a plain-HTTP local server); the production edge sends it always. */
export const DOCS_HSTS = 'max-age=31536000; includeSubDomains';
