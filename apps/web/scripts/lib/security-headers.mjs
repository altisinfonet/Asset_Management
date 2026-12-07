// @ts-check
/**
 * The security headers every edge that serves the static web export must send (ADR 0002 "Edge requirements",
 * architecture section 9). Next.js cannot send headers under `output: 'export'`, so this module is the single
 * written definition: the local static server (`scripts/serve-static.mjs`, used by the e2e suites) applies it,
 * and the Cloud edge (CloudFront response-headers policy) and the self-hosted Caddyfile copy it.
 *
 * SR-11 (security review 2026-12, ED-65): until now no edge definition carried anti-framing, so the signed-in
 * app could be framed by another site (clickjacking). `frame-ancestors 'none'` plus `X-Frame-Options: DENY`
 * close that. The Content-Security-Policy below restricts framing, `<base>`, plugins and form targets; it does
 * NOT yet restrict scripts: the export emits per-page inline bootstrap scripts, so a script policy needs
 * per-page hashes (deferred, see docs/engineering/security-review-2026-12.md). Camera scanning (ED-57) needs
 * `camera=(self)`.
 */
export const EDGE_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'self'",
].join('; ');

/** @type {Readonly<Record<string, string>>} */
export const EDGE_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': EDGE_CSP,
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
});

/**
 * HSTS is sent only over HTTPS (a plain-HTTP development server must not pin it).
 * @type {string}
 */
export const EDGE_HSTS = 'max-age=31536000; includeSubDomains';
