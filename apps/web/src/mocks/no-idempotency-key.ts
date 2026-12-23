import { http, type HttpHandler } from 'msw';
import { problem } from './http';

/**
 * The operations that refuse an `Idempotency-Key`, as the API's guard does (`@NoIdempotencyKey()`,
 * apps/api/src/auth/auth.guard.ts): their answer holds a secret or the result of a connection test, so
 * it is never stored for a replay. The API answers `400 idempotency-key-invalid` when one is sent.
 *
 * Routes under `/v1/auth/` are left out: the typed client never adds a key there. A unit test
 * (no-idempotency-key.test.ts) checks this list against the API's controllers, so a new no-key
 * operation in the API fails the web tests until the mock (and the web client) know it.
 */
export const NO_IDEMPOTENCY_KEY_ROUTES = [
  'POST /v1/api-keys',
  // ED-79: called by Razorpay only (never by the web); the API refuses a key there too
  'POST /v1/billing/razorpay/webhook',
  // ED-85: one webhook URL per payment provider, called by the provider only
  'POST /v1/billing/webhooks/:providerId',
  // ED-85 phase 2: the browser's way back from PayU's hosted page (a form POST from PayU, never the web client)
  'POST /v1/billing/checkout-return/:checkoutId',
  'POST /v1/integrations/snipeit/test',
  // ED-108: "Send a test" of a Slack or Teams link that is not saved yet
  'POST /v1/notification-channels/test',
  'POST /v1/webhooks',
  'POST /v1/webhooks/:id/rotate-secret',
] as const;

/**
 * One handler per route, placed before every other handler: a request with the header is refused like
 * the API refuses it; a request without it falls through to the route's own handler.
 */
export const noIdempotencyKeyHandlers: HttpHandler[] = NO_IDEMPOTENCY_KEY_ROUTES.map((route) => {
  const path = route.slice('POST '.length);
  return http.post(path, ({ request }) => {
    if (!request.headers.has('idempotency-key')) return undefined;
    return problem(400, 'idempotency-key-invalid', 'Idempotency-Key is not accepted here', {
      detail: 'This operation returns secrets and does not accept an Idempotency-Key.',
    });
  });
});
