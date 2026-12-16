// Opt-in check against Paddle Billing's SANDBOX (ED-89, 0.8.3). Never part of CI or the e2e suites: committed tests
// use recorded fixtures (src/billing/paddle/paddle.test.ts) and the fake Paddle server (test/support/fake-paddle.ts).
// Run it by hand after `pnpm build`:
//
//   PADDLE_LIVE_TEST=1 PADDLE_API_KEY=pdl_sdbx_apikey_... PADDLE_CLIENT_TOKEN=test_... \
//     PADDLE_WEBHOOK_SECRET=pdl_ntfset_... node scripts/paddle-live-test.mjs
//
// The keys come from environment variables only (set them in the shell, never in a file of the repository); a live
// key or token is refused (a sandbox API key starts with pdl_sdbx_apikey_, a sandbox client-side token with test_),
// and nothing of them is printed (ids are shortened). What it does, all in the sandbox, through the api's own Paddle
// adapter (`PaddleAdapter`, dist/billing):
//   1. the connection test: `GET /event-types`, then the two products of our plans found or created once (their ids
//      are printed shortened; later runs find them again by our custom data);
//   2. a checkout: a transaction with a non-catalog price for the Starter product (USD 1.00 a month, tax added on
//      top), fetched back (draft, our amount as the subtotal, our references in custom_data, the checkout URL);
//   3. the server-side verification refuses it (nothing was paid);
//   4. the invoice link of an unpaid transaction is refused by Paddle (only completed transactions have one);
//   5. a webhook signature computed both ways (hex HMAC-SHA256 of `ts:body` under the notification secret), a changed
//      body and a stale timestamp refused.
// No money moves: nobody pays the sandbox transaction (an unpaid draft is never billed). Exit 0 when every check
// passed. Not covered without paying by hand in the sandbox's overlay checkout: the completed transaction, the
// subscription Paddle creates, a renewal, a refund adjustment, a cancellation and a plan change.

if (process.env.PADDLE_LIVE_TEST !== '1') {
  console.log(
    'skipped: set PADDLE_LIVE_TEST=1, PADDLE_API_KEY, PADDLE_CLIENT_TOKEN and PADDLE_WEBHOOK_SECRET to run the Paddle sandbox check',
  );
  process.exit(0);
}
const apiKey = process.env.PADDLE_API_KEY;
const clientToken = process.env.PADDLE_CLIENT_TOKEN;
const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET;
if (!apiKey || !clientToken || !webhookSecret) {
  console.error(
    'PADDLE_API_KEY, PADDLE_CLIENT_TOKEN and PADDLE_WEBHOOK_SECRET are required (environment variables)',
  );
  process.exit(2);
}
if (!apiKey.startsWith('pdl_sdbx_apikey_') || !clientToken.startsWith('test_')) {
  console.error('refused: the API key or the client-side token is not a sandbox one');
  process.exit(2);
}

const { PaddleAdapter, PaddleError, VerificationError, paddleSignatureHeader } =
  await import('../dist/billing/index.js');
const short = (id) => (typeof id === 'string' ? `${id.slice(0, 10)}...` : String(id));
let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed += 1;
};
const why = (err) =>
  err instanceof PaddleError
    ? `${err.status} ${err.code ?? ''} ${err.providerMessage}`.trim()
    : String(err);

const base = { apiKey, clientToken, webhookSecret, mode: 'test', timeoutMs: 15_000 };

// 1. the connection, and the products of our plans
let productIds = null;
const conn = await new PaddleAdapter(base).testConnection();
check(conn.ok, 'connection test (GET /event-types, the products)', conn.ok ? '' : conn.error);
if (conn.ok) {
  productIds = conn.settings?.product_ids ?? null;
  check(
    Boolean(productIds?.starter && productIds?.pro),
    'the Starter and Pro products',
    productIds ? `${short(productIds.starter)} ${short(productIds.pro)}` : 'none',
  );
}
const adapter = new PaddleAdapter({ ...base, productIds });

// 2. a checkout's transaction
const paymentId = crypto.randomUUID();
const subscriptionRef = `sub_${paymentId.replace(/-/g, '')}`;
let txnId = null;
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
  txnId = started.providerOrderId;
  check(
    started.kind === 'browser' && /^txn_/.test(txnId) && started.checkout.environment === 'sandbox',
    'transaction created for Paddle.js',
    short(txnId),
  );
  const tx = await adapter.api.fetchTransaction(txnId);
  check(['draft', 'ready'].includes(tx.status), 'not paid yet', tx.status);
  check(
    tx.details?.totals?.subtotal === '100',
    'our amount is the subtotal',
    tx.details?.totals?.subtotal,
  );
  check(
    tx.custom_data?.at_payment === paymentId && tx.custom_data?.at_subscription === subscriptionRef,
    'our references in custom_data',
  );
  check(
    Boolean(tx.checkout?.url),
    'a checkout URL (the default payment link is set)',
    tx.checkout?.url ? 'yes' : 'none',
  );
} catch (err) {
  check(false, 'transaction created', why(err));
}

// 3. verification refuses an unpaid transaction
if (txnId) {
  try {
    await adapter.verifyCheckout({ providerOrderId: txnId, amount: 100, currency: 'USD' }, {});
    check(false, 'unpaid transaction refused', 'it was accepted');
  } catch (err) {
    check(err instanceof VerificationError, 'unpaid transaction refused', err?.reason ?? why(err));
  }
  // 4. no invoice before it is completed
  try {
    await adapter.merchantOfRecord.invoicePdf(txnId);
    check(false, 'no invoice for an unpaid transaction', 'Paddle answered one');
  } catch (err) {
    check(
      err instanceof PaddleError && err.status >= 400 && err.status < 500,
      'no invoice for an unpaid transaction',
      why(err),
    );
  }
}

// 5. the webhook signature both ways (local; Paddle's own deliveries are checked by the api)
const body = JSON.stringify({
  event_id: 'evt_01livecheck000000000000000',
  event_type: 'transaction.completed',
  occurred_at: new Date().toISOString(),
  notification_id: 'ntf_01livecheck000000000000000',
  data: { id: txnId ?? 'txn_01livecheck000000000000000', subscription_id: null },
});
const header = paddleSignatureHeader(webhookSecret, body, Date.now());
let fact = null;
try {
  fact = adapter.parseWebhook(body, { 'paddle-signature': header });
} catch {
  fact = null;
}
check(fact?.kind === 'payment', 'webhook signature accepted');
const refusedWith = (b, h) => {
  try {
    adapter.parseWebhook(b, { 'paddle-signature': h });
    return false;
  } catch (err) {
    return err instanceof VerificationError;
  }
};
check(refusedWith(`${body} `, header), 'a changed body is refused');
check(
  refusedWith(body, paddleSignatureHeader(webhookSecret, body, Date.now() - 10 * 60_000)),
  'a stale timestamp is refused',
);

console.log(failed === 0 ? 'all checks passed' : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
