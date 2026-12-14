// Opt-in check against Cashfree's SANDBOX (ED-85, 0.7.1). Never part of CI or the e2e suites: committed tests use
// recorded fixtures (src/billing/cashfree/cashfree.test.ts) and the fake Cashfree server
// (test/support/fake-cashfree.ts). Run it by hand after `pnpm build`:
//
//   CASHFREE_LIVE_TEST=1 CASHFREE_APP_ID=... CASHFREE_SECRET_KEY=... node scripts/cashfree-live-test.mjs
//
// The keys come from environment variables only (set them in the shell, never in a file of the repository); a
// production app id is refused (a sandbox app id starts with TEST), and nothing of them is printed (ids are
// shortened). What it does, all in the sandbox, through the api's own Cashfree adapter (`CashfreeAdapter`,
// dist/billing):
//   1. the connection test (an authenticated read of a subscription that cannot exist: 404 = keys accepted);
//   2. the first payment of a subscription: a Cashfree subscription with an inline ON_DEMAND plan, the authorisation
//      amount kept as the first payment, cards and UPI AutoPay; fetched back (plan type, amounts, the hosted
//      checkout's session);
//   3. the server-side verification refuses the unpaid authorisation (nothing was paid);
//   4. a webhook signature computed both ways (base64 HMAC-SHA256 of timestamp + body under the secret key);
//   5. the subscription cancelled again (manage CANCEL; Cashfree may refuse to cancel one never authorised: shown).
// No money moves: nobody authorises the sandbox subscription. Exit 0 when every check passed.

if (process.env.CASHFREE_LIVE_TEST !== '1') {
  console.log(
    'skipped: set CASHFREE_LIVE_TEST=1, CASHFREE_APP_ID and CASHFREE_SECRET_KEY to run the Cashfree sandbox check',
  );
  process.exit(0);
}
const appId = process.env.CASHFREE_APP_ID;
const secretKey = process.env.CASHFREE_SECRET_KEY;
if (!appId || !secretKey) {
  console.error('CASHFREE_APP_ID and CASHFREE_SECRET_KEY are required (environment variables)');
  process.exit(2);
}
if (!appId.startsWith('TEST')) {
  console.error('refused: the app id is not a sandbox (TEST...) app id');
  process.exit(2);
}

const { CashfreeAdapter, VerificationError, ProviderError, cashfreeWebhookSignature } =
  await import('../dist/billing/index.js');
const adapter = new CashfreeAdapter({
  appId,
  secretKey,
  mode: 'test',
  timeoutMs: 15_000,
  inrAutoDebitLimit: 1_500_000,
});
const short = (id) => (typeof id === 'string' ? `${id.slice(0, 10)}...` : String(id));
let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed += 1;
};

// 1. the connection
const conn = await adapter.testConnection();
check(conn.ok, 'connection test', conn.ok ? '' : conn.error);

// 2. a subscription with an ON_DEMAND plan (the first payment's checkout)
const paymentId = crypto.randomUUID();
let subscriptionId = null;
try {
  const started = await adapter.createCheckout({
    paymentId,
    subscriptionRef: `sub_${paymentId.replace(/-/g, '')}`,
    amount: 412_882,
    currency: 'INR',
    description: 'Starter plan, monthly',
    payer: { name: 'Live check', email: 'live-check@example.org', contact: '+919999999999' },
    mandate: {
      maxAmount: 412_882,
      frequency: 'monthly',
      expireAt: Math.floor(Date.now() / 1000) + 365 * 86_400,
    },
    customerId: null,
    notes: { check: 'cashfree-live-test' },
  });
  subscriptionId = started.providerOrderId;
  check(
    started.kind === 'browser' && Boolean(started.checkout.sessionId),
    'subscription created with a checkout session',
    short(subscriptionId),
  );
  const sub = await adapter.api.fetchSubscription(subscriptionId);
  check(
    sub.plan_details?.plan_type === 'ON_DEMAND',
    'its plan is ON_DEMAND',
    sub.plan_details?.plan_type,
  );
  check(
    sub.plan_details?.plan_max_amount === 4128.82,
    'max amount in rupees',
    String(sub.plan_details?.plan_max_amount),
  );
  check(
    sub.authorization_details?.authorization_amount === 4128.82 &&
      sub.authorization_details?.authorization_amount_refund === false,
    'the authorisation is the first payment, kept',
    JSON.stringify({
      amount: sub.authorization_details?.authorization_amount,
      refund: sub.authorization_details?.authorization_amount_refund,
    }),
  );
  check(sub.subscription_status === 'INITIALIZED', 'not authorised yet', sub.subscription_status);
} catch (err) {
  check(
    false,
    'subscription created',
    err instanceof ProviderError ? `${err.status} ${err.providerMessage}` : String(err),
  );
}

// 3. verification refuses an unpaid checkout
if (subscriptionId) {
  try {
    await adapter.verifyCheckout(
      { providerOrderId: subscriptionId, amount: 412_882, currency: 'INR' },
      { subscription_id: subscriptionId },
    );
    check(false, 'unpaid checkout refused', 'it was accepted');
  } catch (err) {
    check(err instanceof VerificationError, 'unpaid checkout refused', err?.reason ?? String(err));
  }
}

// 4. the webhook signature both ways (local; Cashfree's own deliveries are checked by the api)
const body = '{"type":"SUBSCRIPTION_PAYMENT_SUCCESS","data":{}}';
const ts = String(Date.now());
const sig = cashfreeWebhookSignature(secretKey, ts, body);
let fact = null;
try {
  fact = adapter.parseWebhook(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sig });
} catch {
  fact = null;
}
check(fact?.event === 'SUBSCRIPTION_PAYMENT_SUCCESS', 'webhook signature accepted');
let refused = false;
try {
  adapter.parseWebhook(`${body} `, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sig });
} catch (err) {
  refused = err instanceof VerificationError;
}
check(refused, 'a changed body is refused');

// 5. cleanup
if (subscriptionId) {
  try {
    await adapter.cancelMandate({ customerId: null, tokenId: subscriptionId });
    console.log(`ok   subscription ${short(subscriptionId)} cancelled`);
  } catch (err) {
    console.log(
      `note subscription ${short(subscriptionId)} not cancelled (it expires unused): ${err instanceof ProviderError ? `${err.status} ${err.providerMessage}` : String(err)}`,
    );
  }
}

console.log(failed === 0 ? 'all checks passed' : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
