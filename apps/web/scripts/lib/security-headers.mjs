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
 *
 * Razorpay Checkout (ED-79, plan decision 33): the plan page and paid sign-up load
 * https://checkout.razorpay.com/v1/checkout.js, which renders its checkout in an iframe from
 * https://api.razorpay.com and may open popups (3-D Secure, UPI apps) that report back to their opener.
 * So `payment=(self "https://api.razorpay.com")` lets Razorpay's frame use the Payment Request API, and
 * `Cross-Origin-Opener-Policy: same-origin-allow-popups` keeps the opener of the popups this page opens
 * (`same-origin` severed it and the payment never completed). When SR-16 adds a script policy, it must allow
 * Razorpay: `script-src https://checkout.razorpay.com`, `frame-src https://api.razorpay.com` and
 * `connect-src https://lumberjack.razorpay.com` (Razorpay's telemetry), besides the app's own sources.
 *
 * Cashfree (ED-85, 0.7.1): the page loads https://sdk.cashfree.com/js/v3/cashfree.js, whose
 * `subscriptionsCheckout` POSTs a form to Cashfree's hosted subscription checkout (target `_blank`:
 * https://sandbox.cashfree.com/pg/view/sessions/checkout/subs for a test account, https://api.cashfree.com/... live).
 * So `form-action` allows those two hosts besides 'self'. When SR-16 adds a script policy, it must allow
 * `script-src https://sdk.cashfree.com`.
 *
 * PayU (ED-85 phase 2): its hosted checkout is a FORM POST from the plan page (and paid sign-up) to
 * https://secure.payu.in/_payment (test mode https://test.payu.in/_payment), so `form-action` allows PayU's hosts
 * (`https://*.payu.in`: browsers also check the redirects of a form submission, and PayU's page may move on to
 * another of its hosts).
 * PayU then posts the browser back to our API (`/v1/billing/checkout-return/...`, same origin).
 *
 * Paddle (ED-89, the Merchant of Record outside India): the plan page loads https://cdn.paddle.com/paddle/v2/paddle.js,
 * whose overlay checkout is an iframe from https://buy.paddle.com (sandbox: https://sandbox-buy.paddle.com) that may
 * offer Apple Pay or Google Pay: `payment=` allows those two frames too. Paddle publishes no official list of its
 * hosts for a content security policy (checked 2026-12-16), so when SR-16 adds a script policy it must allow at least
 * `script-src https://cdn.paddle.com`, `frame-src https://buy.paddle.com https://sandbox-buy.paddle.com` and
 * `connect-src https://*.paddle.com` (and check the browser console against Paddle's sandbox: images and styles of
 * the overlay are inside its own frame).
 *
 * Error tracking (M6-MON-01): with `NEXT_PUBLIC_SENTRY_DSN` set at build time the app POSTs its errors to the
 * GlitchTip origin of that DSN (`text/plain`, no preflight). The policy has no `connect-src` (nor `default-src`)
 * today, so that needs no change here; when SR-16 adds one it must list that origin, and only when the DSN is set.
 */
export const EDGE_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'self' https://sandbox.cashfree.com https://api.cashfree.com https://*.payu.in",
].join('; ');

/** @type {Readonly<Record<string, string>>} */
export const EDGE_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': EDGE_CSP,
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy':
    'camera=(self), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com" "https://buy.paddle.com" "https://sandbox-buy.paddle.com")',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
});

/**
 * HSTS is sent only over HTTPS (a plain-HTTP development server must not pin it).
 * @type {string}
 */
export const EDGE_HSTS = 'max-age=31536000; includeSubDomains';
