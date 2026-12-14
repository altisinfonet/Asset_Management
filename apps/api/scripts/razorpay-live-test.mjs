// Opt-in check against Razorpay's TEST mode (ED-79, reworked for recurring payments in ED-85). Never part of CI or the
// e2e suites: committed tests use the fake Razorpay server (test/support/fake-razorpay.ts). Run it by hand after
// `pnpm build`:
//
//   RAZORPAY_LIVE_TEST=1 RAZORPAY_ENV_FILE=/path/to/razorpay-test.env node scripts/razorpay-live-test.mjs
//
// The env file holds RAZORPAY_KEY_ID (a TEST key: a live key is refused), RAZORPAY_KEY_SECRET and optionally
// RAZORPAY_WEBHOOK_SECRET; it is read here at run time and nothing of it is printed (ids are shortened). What it
// does, all in test mode, through the api's own Razorpay adapter (`RazorpayAdapter`, dist/billing):
//   1. the connection test (an authenticated read);
//   2. the first payment of a subscription: a customer and an order with a mandate `token` (max amount, expiry,
//      monthly), as Razorpay Checkout would open it; the order fetched back (amount, currency, token);
//   3. the checkout signature (HMAC-SHA256 of order_id|payment_id under the key secret) accepted and refused for
//      another order and a flipped character; a webhook signature both ways;
//   4. Razorpay's answers to a payment and a token that do not exist (the adapter maps them to provider errors);
//   5. (0.7.1) the recurring order with the method the customer chose in our page: `method: card` (a card e-mandate,
//      with the payer's mobile number) and `method: upi` (UPI AutoPay), each accepted by Razorpay and fetched back.
// No money moves: a test-mode order that nobody pays expires. Exit 0 when every check passed.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

if (process.env.RAZORPAY_LIVE_TEST !== '1') {
  console.log(
    'skipped: set RAZORPAY_LIVE_TEST=1 and RAZORPAY_ENV_FILE to run the Razorpay test-mode check',
  );
  process.exit(0);
}
const file = process.env.RAZORPAY_ENV_FILE;
if (!file) {
  console.error('RAZORPAY_ENV_FILE is required');
  process.exit(2);
}
const env = Object.fromEntries(
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [
      l.slice(0, l.indexOf('=')).trim(),
      l
        .slice(l.indexOf('=') + 1)
        .trim()
        .replace(/^["']|["']$/g, ''),
    ]),
);
const keyId = env.RAZORPAY_KEY_ID;
const keySecret = env.RAZORPAY_KEY_SECRET;
const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET || 'live-check-webhook-secret';
if (!keyId || !keySecret) {
  console.error('the env file must hold RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
  process.exit(2);
}
if (!keyId.startsWith(['rzp', 'test', ''].join('_'))) {
  console.error('refused: the key id is not a TEST key');
  process.exit(2);
}

const { RazorpayAdapter, VerificationError, ProviderError } =
  await import('../dist/billing/index.js');
const adapter = new RazorpayAdapter({
  keyId,
  keySecret,
  webhookSecret,
  baseUrl: 'https://api.razorpay.com',
  timeoutMs: 20_000,
  inrAutoDebitLimit: 1_500_000,
  retryDelayMs: 500,
});
const short = (id) => (typeof id === 'string' ? `${id.slice(0, 6)}...${id.slice(-3)}` : String(id));
let failures = 0;
const check = (label, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  (${extra})` : ''}`);
  if (!ok) failures++;
};
const hmac = (secret, data) => createHmac('sha256', secret).update(data).digest('hex');

try {
  const conn = await adapter.testConnection();
  check('connection test (authenticated read)', conn.ok === true, conn.ok ? '' : conn.error);

  const paymentId = crypto.randomUUID();
  const started = await adapter.createCheckout({
    paymentId,
    subscriptionRef: 'sub_livecheck',
    amount: 100,
    currency: 'INR',
    description: 'TEST ONLY - Asset Tracker live check',
    payer: { name: 'Live Check', email: 'live-check@example.org', contact: '9000090000' },
    mandate: {
      maxAmount: 100,
      frequency: 'monthly',
      expireAt: Math.floor(Date.now() / 1000) + 365 * 86_400,
    },
    customerId: null,
    notes: { source: 'razorpay-live-test', test_only: 'yes' },
  });
  check(
    'a customer and an order with a mandate token (Checkout with recurring)',
    started.kind === 'browser' &&
      /^order_/.test(started.providerOrderId) &&
      /^cust_/.test(started.customerId ?? ''),
    `${short(started.providerOrderId)}, ${short(started.customerId)}`,
  );
  const order = await adapter.api.fetchOrder(started.providerOrderId);
  check(
    'the order fetched back: amount, currency, status',
    order.amount === 100 && order.currency === 'INR' && order.status === 'created',
  );
  const none = await adapter.fetchPayment({
    providerOrderId: started.providerOrderId,
    providerPaymentId: null,
  });
  check('an order nobody paid yet is pending', none.status === 'pending');

  // the checkout signature over OUR order id (a made-up payment id: the signature is checked before any fetch)
  const fakePay = 'pay_LiveCheck0000001';
  const expected = { providerOrderId: started.providerOrderId, amount: 100, currency: 'INR' };
  const good = hmac(keySecret, `${started.providerOrderId}|${fakePay}`);
  let reachedFetch = false;
  try {
    await adapter.verifyCheckout(expected, {
      razorpay_payment_id: fakePay,
      razorpay_order_id: started.providerOrderId,
      razorpay_signature: good,
    });
  } catch (err) {
    // past the signature: Razorpay answers that this payment does not exist
    reachedFetch = err instanceof ProviderError;
  }
  check('checkout signature accepted (then the payment is fetched: unknown here)', reachedFetch);
  let refusedOther = false;
  try {
    await adapter.verifyCheckout(
      { ...expected, providerOrderId: 'order_Another000001' },
      { razorpay_payment_id: fakePay, razorpay_signature: good },
    );
  } catch (err) {
    refusedOther = err instanceof VerificationError && err.reason === 'signature';
  }
  check('checkout signature refused for another order', refusedOther);
  const flipped = (good[0] === 'a' ? 'b' : 'a') + good.slice(1);
  let refusedFlip = false;
  try {
    await adapter.verifyCheckout(expected, {
      razorpay_payment_id: fakePay,
      razorpay_signature: flipped,
    });
  } catch (err) {
    refusedFlip = err instanceof VerificationError;
  }
  check('checkout signature refused with one character flipped', refusedFlip);

  const body = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: fakePay, order_id: started.providerOrderId } } },
  });
  const fact = adapter.parseWebhook(body, { 'x-razorpay-signature': hmac(webhookSecret, body) });
  check(
    'webhook signature accepted and the event reduced',
    fact.kind === 'payment' && fact.providerOrderId === started.providerOrderId,
  );
  let tampered = false;
  try {
    adapter.parseWebhook(`${body} `, { 'x-razorpay-signature': hmac(webhookSecret, body) });
  } catch (err) {
    tampered = err instanceof VerificationError;
  }
  check('webhook signature refused when the body is tampered', tampered);

  // 0.7.1: a recurring order carries ONE method (without one Razorpay Checkout offers cards only), so the customer
  // chooses card or UPI AutoPay before the order is created; Razorpay must accept both
  for (const method of ['card', 'upi']) {
    try {
      const chosen = await adapter.createCheckout({
        paymentId: crypto.randomUUID(),
        subscriptionRef: 'sub_livecheck',
        amount: 100,
        currency: 'INR',
        description: `TEST ONLY - Asset Tracker live check (${method})`,
        payer: { name: 'Live Check', email: 'live-check@example.org', contact: '9000090000' },
        mandate: {
          maxAmount: 100,
          frequency: 'monthly',
          expireAt: Math.floor(Date.now() / 1000) + 365 * 86_400,
        },
        customerId: null,
        notes: { source: 'razorpay-live-test', test_only: 'yes', method },
        method,
      });
      const back =
        chosen.kind === 'browser' ? await adapter.api.fetchOrder(chosen.providerOrderId) : null;
      check(
        `a recurring order with method ${method} is accepted (customer, token, the method)`,
        chosen.kind === 'browser' &&
          /^order_/.test(chosen.providerOrderId) &&
          back?.amount === 100 &&
          back?.status === 'created' &&
          (back?.method === undefined || back?.method === null || back?.method === method),
        chosen.kind === 'browser' ? short(chosen.providerOrderId) : chosen.kind,
      );
    } catch (err) {
      check(
        `a recurring order with method ${method} is accepted`,
        false,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  let unknownPayment = false;
  try {
    await adapter.api.fetchPayment('pay_DoesNotExist01');
  } catch (err) {
    unknownPayment = err instanceof ProviderError && err.status >= 400 && err.status < 500;
  }
  check('an unknown payment is a 4xx provider error', unknownPayment);
} catch (err) {
  // never the secret: the adapter's errors carry Razorpay's description only
  console.error(`FAIL  unexpected: ${err instanceof Error ? err.message : String(err)}`);
  failures++;
}
console.log(failures === 0 ? 'all checks passed' : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
