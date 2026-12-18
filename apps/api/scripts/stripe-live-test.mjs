// Opt-in check against Stripe's TEST MODE (ED-99, 0.8.7). Never part of CI or the e2e suites: committed tests use the
// fake Stripe server (test/support/fake-stripe.ts) and unit tests (src/billing/stripe/stripe.test.ts).
// Run it by hand after `pnpm build`:
//
//   STRIPE_LIVE_TEST=1 STRIPE_SECRET_KEY=sk_test_... STRIPE_PUBLISHABLE_KEY=pk_test_... \
//     STRIPE_WEBHOOK_SECRET=whsec_... node scripts/stripe-live-test.mjs
//
// The keys come from environment variables only (set them in the shell, never in a file of the repository); a live
// key is refused (only sk_test_ / rk_test_ and pk_test_), and nothing of them is printed (ids are shortened). What it
// does, all in test mode, through the api's own Stripe adapter (`StripeAdapter`, dist/billing):
//   1. the connection test: `GET /v1/account` (its country and default currency are printed), then the two products
//      of our plans found or created once (later runs find them again by their metadata);
//   2. a checkout: a Checkout Session (subscription mode) at USD 1.00 a month with our references, fetched back (open,
//      unpaid, our amount, its URL on checkout.stripe.com);
//   3. the server-side verification refuses it (nothing was paid); the session is expired again;
//   4. a webhook signature (HMAC-SHA256 of `t.body` under the signing secret) accepted, a changed body and a stale
//      timestamp refused.
// No money moves (test mode). Exit 0 when every check passed. To go further by hand (the completed payment, the
// subscription, a renewal, a failed payment, a refund): pay the session's URL with Stripe's test card 4242 4242 4242
// 4242 while `stripe listen --forward-to <api>/v1/billing/webhooks/<provider id>` forwards the events to a local API
// (docs/engineering/payments.md section 12).

if (process.env.STRIPE_LIVE_TEST !== '1') {
  console.log(
    'skipped: set STRIPE_LIVE_TEST=1, STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY and STRIPE_WEBHOOK_SECRET to run the Stripe test-mode check',
  );
  process.exit(0);
}
const secretKey = process.env.STRIPE_SECRET_KEY;
const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
if (!secretKey || !publishableKey || !webhookSecret) {
  console.error(
    'STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY and STRIPE_WEBHOOK_SECRET are required (environment variables)',
  );
  process.exit(2);
}
if (!/^(sk|rk)_test_/.test(secretKey) || !publishableKey.startsWith('pk_test_')) {
  console.error('refused: the secret key or the publishable key is not a test-mode one');
  process.exit(2);
}

const { StripeAdapter, StripeError, VerificationError, stripeSignatureHeader } =
  await import('../dist/billing/index.js');
const short = (id) => (typeof id === 'string' ? `${id.slice(0, 10)}...` : String(id));
let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed += 1;
};
const why = (err) =>
  err instanceof StripeError
    ? `${err.status} ${err.code ?? ''} ${err.providerMessage}`.trim()
    : String(err);

const base = {
  secretKey,
  publishableKey,
  webhookSecret,
  mode: 'test',
  timeoutMs: 15_000,
  returnUrl: (id, _owner, result) =>
    `https://example.org/settings/plan/?checkout=${id}&provider=stripe&result=${result}`,
};

// 1. the connection, the account, and the products of our plans
let productIds = null;
const conn = await new StripeAdapter(base).testConnection();
check(conn.ok, 'connection test (GET /v1/account, the products)', conn.ok ? '' : conn.error);
if (conn.ok) {
  productIds = conn.settings?.product_ids ?? null;
  console.log(
    `     account country ${conn.settings?.account_country ?? '?'}, default currency ${conn.settings?.account_currency ?? '?'}`,
  );
  check(
    Boolean(productIds?.starter && productIds?.pro),
    'the Starter and Pro products',
    productIds ? `${short(productIds.starter)} ${short(productIds.pro)}` : 'none',
  );
}
const adapter = new StripeAdapter({ ...base, productIds });

// 2. a checkout's session
const paymentId = crypto.randomUUID();
const subscriptionRef = `sub_${paymentId.replace(/-/g, '')}`;
let sessionId = null;
try {
  const started = await adapter.createCheckout({
    paymentId,
    subscriptionRef,
    amount: 100,
    currency: 'USD',
    description: 'Starter plan, monthly',
    payer: { name: 'Live check', email: 'live-check@example.org' },
    mandate: { maxAmount: 100, frequency: 'monthly', expireAt: 0 },
    customerId: null,
    notes: { plan: 'starter', interval: 'monthly' },
  });
  sessionId = started.providerOrderId;
  check(
    started.kind === 'browser' &&
      /^cs_test_/.test(sessionId) &&
      /^https:\/\/checkout\.stripe\.com\//.test(started.checkout.redirectUrl ?? ''),
    'Checkout Session created (its URL on checkout.stripe.com)',
    short(sessionId),
  );
  const s = await adapter.api.fetchCheckoutSession(sessionId);
  check(s.status === 'open' && s.payment_status === 'unpaid', 'not paid yet', `${s.status}`);
  check(s.amount_subtotal === 100, 'our amount', String(s.amount_subtotal));
  check(
    s.metadata?.at_payment === paymentId && s.client_reference_id === paymentId,
    'our references in metadata and client_reference_id',
  );
} catch (err) {
  check(false, 'Checkout Session created', why(err));
}

// 3. verification refuses an unpaid session; then it is expired
if (sessionId) {
  try {
    await adapter.verifyCheckout({ providerOrderId: sessionId, amount: 100, currency: 'USD' }, {});
    check(false, 'unpaid session refused', 'it was accepted');
  } catch (err) {
    check(err instanceof VerificationError, 'unpaid session refused', err?.reason ?? why(err));
  }
  await adapter.expireCheckout(sessionId);
  const s = await adapter.api.fetchCheckoutSession(sessionId).catch(() => null);
  check(s?.status === 'expired', 'the session is expired again', s?.status ?? 'unknown');
}

// 4. the webhook signature (local; Stripe's own deliveries are checked by the api through `stripe listen`)
const body = JSON.stringify({
  id: 'evt_livecheck0000000000000000',
  object: 'event',
  type: 'checkout.session.expired',
  data: { object: { id: sessionId ?? 'cs_test_livecheck', object: 'checkout.session' } },
});
const sign = (b, at) => ({ 'stripe-signature': stripeSignatureHeader(webhookSecret, b, at) });
let fact = null;
try {
  fact = adapter.parseWebhook(body, sign(body, Date.now()));
} catch {
  fact = null;
}
check(fact !== null, 'webhook signature accepted');
const refused = (b, h) => {
  try {
    adapter.parseWebhook(b, h);
    return false;
  } catch (err) {
    return err instanceof VerificationError;
  }
};
check(refused(`${body} `, sign(body, Date.now())), 'a changed body is refused');
check(refused(body, sign(body, Date.now() - 10 * 60_000)), 'a stale timestamp is refused');

console.log(failed === 0 ? 'all checks passed' : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
