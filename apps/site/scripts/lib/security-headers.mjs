// @ts-check
/**
 * The security headers every edge that serves the website's static export must send (independent security review
 * 2026-12-16, INFO 3; ADR 0002 "Edge requirements"): the same rules as the app's
 * (apps/web/scripts/lib/security-headers.mjs) without what only the app needs (the camera, the payment providers'
 * forms and frames). The local static server (`scripts/serve-static.mjs`, used by the Playwright suite) applies
 * them; the production edge of the website copies them. The site loads live prices from the API with `fetch` (CORS,
 * `GET /v1/public/prices`), which a `frame-ancestors`/`base-uri`/`object-src`/`form-action` policy does not touch;
 * like the app, a script policy is deferred (the export emits inline bootstrap scripts).
 */
export const SITE_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'self'",
].join('; ');

/** @type {Readonly<Record<string, string>>} */
export const SITE_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': SITE_CSP,
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
});

/**
 * HSTS: sent only over HTTPS (a plain-HTTP local server must never pin it); the production edge sends it always.
 * @type {string}
 */
export const SITE_HSTS = 'max-age=31536000; includeSubDomains';
