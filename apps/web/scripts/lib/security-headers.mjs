// @ts-check
/**
 * The security headers every edge that serves the static web export must send (ADR 0002 "Edge requirements",
 * architecture section 9). Next.js cannot send headers under `output: 'export'`, so this module is the single
 * written definition: the static server (`scripts/serve-static.mjs`: the e2e suites and the web runtime image of
 * `apps/web/Dockerfile`) applies it, and any other edge copies it (ADR 0002).
 *
 * SR-11 (security review 2026-12, ED-65): anti-framing, `frame-ancestors 'none'` plus `X-Frame-Options: DENY`.
 *
 * SR-16 (AUDIT B.119, ED-92): a full Content Security Policy. Scripts run only from this origin, from the three
 * payment providers' script hosts and as the page's own inline bootstrap scripts named by their SHA-256 hashes:
 * `pnpm build` writes each page's `script-src` into a `<meta http-equiv="Content-Security-Policy">`
 * (`scripts/apply-csp.mjs`, shared code in `scripts/lib/export-csp.mjs` at the repository root) and the static server
 * copies it into the header of that page. No `'unsafe-inline'` and no `'unsafe-eval'` for scripts;
 * `'wasm-unsafe-eval'` lets the ZXing WebAssembly decoder of camera scanning (ED-57, served from this origin) compile.
 * Everything else falls back to `default-src 'none'`.
 *
 * What only run time knows comes from the server's configuration: the origin of the files (presigned object-storage
 * URLs: photos are images, uploads are `PUT`s) and an API origin other than this one (normally `/v1` is this origin).
 *
 * Styles: `'unsafe-inline'` stays for styles only. React and Radix render `style="..."` attributes into the exported
 * HTML (148 in the export of 0.8.4), and the providers' checkout scripts add `<style>` elements and inline styles to
 * the page for their overlays. Inline styles cannot run code.
 *
 * Payment providers (their hosts, docs/engineering/payments.md):
 *   - Razorpay (ED-79): `checkout.razorpay.com/v1/checkout.js` renders its checkout in a frame from api.razorpay.com,
 *     sends telemetry to lumberjack.razorpay.com and may open popups (3-D Secure, UPI apps) that report back to their
 *     opener: `payment=(self "https://api.razorpay.com")` and COOP `same-origin-allow-popups`.
 *   - Cashfree (ED-85): `sdk.cashfree.com/js/v3/cashfree.js`; `subscriptionsCheckout` POSTs a form (target `_blank`) to
 *     sandbox.cashfree.com or api.cashfree.com: `form-action`.
 *   - PayU (ED-85 phase 2): a form POST to https://secure.payu.in/_payment (test https://test.payu.in) that may
 *     redirect between PayU's hosts (browsers check a form's redirects too): `form-action https://*.payu.in`.
 *   - Paddle (ED-89): `cdn.paddle.com/paddle/v2/paddle.js`, its overlay a frame from buy.paddle.com (sandbox:
 *     sandbox-buy.paddle.com) that may offer Apple Pay or Google Pay (`payment=`). Paddle publishes no list of hosts
 *     for a CSP (checked 2026-12-16), so its requests are allowed to `https://*.paddle.com`.
 *   The e2e suite opens each provider's checkout with stand-ins served on those exact URLs (`e2e/csp.spec.ts`); the
 *   real sandboxes are a founder check (FOUNDER-TODO).
 *
 * Error tracking (M6-MON-01): with `NEXT_PUBLIC_SENTRY_DSN` set at build time the app POSTs its errors to the
 * GlitchTip origin of that DSN (`text/plain`, no preflight), so `connect-src` lists that origin (`errorOrigins`, the
 * static server's `--error-origin` / WEB_ERROR_ORIGIN, by default the origin of NEXT_PUBLIC_SENTRY_DSN); unset, no
 * origin is added and nothing is sent.
 */
import { serializeCsp } from '../../../../scripts/lib/export-csp.mjs';

/** Script hosts of the payment providers' browser SDKs. */
export const PROVIDER_SCRIPT_HOSTS = Object.freeze([
  'https://checkout.razorpay.com',
  'https://sdk.cashfree.com',
  'https://cdn.paddle.com',
]);

/** Frames of the providers' checkouts. */
export const PROVIDER_FRAME_HOSTS = Object.freeze([
  'https://api.razorpay.com',
  'https://buy.paddle.com',
  'https://sandbox-buy.paddle.com',
]);

/** What the providers' scripts fetch from the page itself (telemetry, sessions). */
export const PROVIDER_CONNECT_HOSTS = Object.freeze([
  'https://api.razorpay.com',
  'https://lumberjack.razorpay.com',
  'https://sdk.cashfree.com',
  'https://api.cashfree.com',
  'https://sandbox.cashfree.com',
  'https://*.paddle.com',
]);

/** Images the providers' scripts may show in the page (logos, loaders). */
export const PROVIDER_IMG_HOSTS = Object.freeze([
  'https://cdn.razorpay.com',
  'https://cdn.paddle.com',
]);

/** Where a checkout form may post: Cashfree's and PayU's hosted pages. */
export const FORM_ACTION = Object.freeze([
  "'self'",
  'https://sandbox.cashfree.com',
  'https://api.cashfree.com',
  'https://*.payu.in',
]);

/**
 * The page's own script policy, written into every exported page by `scripts/apply-csp.mjs` (with the page's inline
 * script hashes appended) and copied into the header by the static server.
 * @type {Array<[string, string[]]>}
 */
export const WEB_META_DIRECTIVES = [
  ['script-src', ["'self'", "'wasm-unsafe-eval'", ...PROVIDER_SCRIPT_HOSTS]],
];

/** @param {string | undefined} value  a comma or space separated list of origins */
export function originList(value) {
  return (value ?? '')
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => {
      const url = new URL(v);
      if (url.protocol !== 'https:' && url.protocol !== 'http:')
        throw new Error(`Not an origin: ${v}`);
      return url.origin;
    });
}

/**
 * The header policy without `script-src` (the page brings it, see `pageCsp` in scripts/lib/export-csp.mjs).
 * @param {{
 *   filesOrigins?: readonly string[],
 *   apiOrigins?: readonly string[],
 *   errorOrigins?: readonly string[],
 *   https?: boolean,
 *   reportUri?: string,
 *   defaultSrc?: boolean,
 * }} [options]
 *   filesOrigins: the object storage's public origin(s) (S3_PUBLIC_ENDPOINT / the files domain).
 *   apiOrigins: the API's origin when it is not this origin.
 *   errorOrigins: the error tracker's origin (GlitchTip, from the DSN) when error reporting is on.
 *   https: the page was requested over HTTPS: adds `upgrade-insecure-requests`.
 *   reportUri: test runs only.
 *   defaultSrc: false for an edge that cannot send per-page headers (ADR 0002): no `default-src 'none'`, so the
 *     scripts are left to the page's meta tag.
 * @returns {string}
 */
export function webCsp({
  filesOrigins = [],
  apiOrigins = [],
  errorOrigins = [],
  https = false,
  reportUri,
  defaultSrc = true,
} = {}) {
  /** @type {Array<[string, string[]]>} */
  const directives = [];
  /** @param {string} name @param {readonly string[]} sources */
  const add = (name, sources) => directives.push([name, [...new Set(sources)]]);
  if (defaultSrc) add('default-src', ["'none'"]);
  add('style-src', ["'self'", "'unsafe-inline'"]);
  add('img-src', ["'self'", 'data:', 'blob:', ...filesOrigins, ...PROVIDER_IMG_HOSTS]);
  add('font-src', ["'self'"]);
  add('connect-src', [
    "'self'",
    ...apiOrigins,
    ...filesOrigins,
    ...errorOrigins,
    ...PROVIDER_CONNECT_HOSTS,
  ]);
  add('media-src', ["'self'", 'blob:']);
  add('worker-src', ["'self'"]);
  add('frame-src', PROVIDER_FRAME_HOSTS);
  add('manifest-src', ["'self'"]);
  add('object-src', ["'none'"]);
  add('base-uri', ["'none'"]);
  add('form-action', FORM_ACTION);
  add('frame-ancestors', ["'none'"]);
  if (https) add('upgrade-insecure-requests', []);
  if (reportUri) add('report-uri', [reportUri]);
  return serializeCsp(directives);
}

/** The policy of a plain local run (no files origin, HTTP): what the unit tests and the docs show. */
export const EDGE_CSP = webCsp();

/** @type {Readonly<Record<string, string>>} */
export const EDGE_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': EDGE_CSP,
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy':
    'camera=(self), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com" "https://buy.paddle.com" "https://sandbox-buy.paddle.com"), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  // Our files are for this origin only; the providers' frames and scripts are other origins' resources (CORP is
  // about who may embed OUR responses), so `same-origin` breaks nothing here.
  'cross-origin-resource-policy': 'same-origin',
  'origin-agent-cluster': '?1',
  'x-permitted-cross-domain-policies': 'none',
});

/**
 * HSTS is sent only over HTTPS (a plain-HTTP development server must not pin it).
 * @type {string}
 */
export const EDGE_HSTS = 'max-age=31536000; includeSubDomains';
