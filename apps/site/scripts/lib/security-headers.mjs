// @ts-check
/**
 * The security headers every edge that serves the website's static export must send (independent security review
 * 2026-12-16, INFO 3; ADR 0002 "Edge requirements"): the same rules as the app's
 * (apps/web/scripts/lib/security-headers.mjs) without what only the app needs (the camera, the payment providers'
 * scripts, forms and frames). The static server (`scripts/serve-static.mjs`, used by the Playwright suite) applies
 * them; the production edge of the website copies them.
 *
 * SR-16 (AUDIT B.119): a full Content Security Policy. `pnpm build` writes each page's own policy into the page
 * (`scripts/apply-csp.mjs`): `script-src 'self'` plus the SHA-256 hashes of the page's inline bootstrap scripts, and
 * `connect-src` for the live prices (`GET /v1/public/prices` on the API origin of site.config.ts, known at build
 * time). The static server copies those into the header; everything else falls back to `default-src 'none'`. The site
 * renders no inline styles, so styles come from this origin only.
 */
import { serializeCsp } from '../../../../scripts/lib/export-csp.mjs';

/**
 * The page's own policy (the page's inline-script hashes are appended to `script-src` at build time).
 * @param {string} apiUrl  site.config.ts `apiUrl` (empty: the API is this origin)
 * @returns {Array<[string, string[]]>}
 */
export function siteMetaDirectives(apiUrl) {
  const api = apiUrl ? new URL(apiUrl).origin : null;
  return [
    ['script-src', ["'self'"]],
    ['connect-src', api ? ["'self'", api] : ["'self'"]],
  ];
}

/**
 * The header policy without the page's own directives (see `pageCsp` in scripts/lib/export-csp.mjs).
 * @param {{ https?: boolean, reportUri?: string, defaultSrc?: boolean }} [options]
 *   defaultSrc: false for an edge that cannot send per-page headers (ADR 0002): scripts and fetches are left to the
 *   page's meta tag.
 */
export function siteCsp({ https = false, reportUri, defaultSrc = true } = {}) {
  /** @type {Array<[string, string[]]>} */
  const directives = [
    ...(defaultSrc ? [/** @type {[string, string[]]} */ (['default-src', ["'none'"]])] : []),
    ['style-src', ["'self'"]],
    ['img-src', ["'self'", 'data:']],
    ['font-src', ["'self'"]],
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
export const SITE_CSP = siteCsp();

/** @type {Readonly<Record<string, string>>} */
export const SITE_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': SITE_CSP,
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

/**
 * HSTS: sent only over HTTPS (a plain-HTTP local server must never pin it); the production edge sends it always.
 * @type {string}
 */
export const SITE_HSTS = 'max-age=31536000; includeSubDomains';
