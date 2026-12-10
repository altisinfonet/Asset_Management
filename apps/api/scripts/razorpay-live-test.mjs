// Opt-in check against Razorpay's TEST mode (M6-BILL-01, ED-79). Never part of CI or the e2e suites: committed tests
// use the fake Razorpay server (test/support/fake-razorpay.ts). Run it by hand after `pnpm build`:
//
//   RAZORPAY_LIVE_TEST=1 RAZORPAY_ENV_FILE=/path/to/razorpay-test.env node scripts/razorpay-live-test.mjs
//
// The env file holds RAZORPAY_KEY_ID (a TEST key: it must not be a live key) and RAZORPAY_KEY_SECRET; it is read here
// at run time and nothing of it is printed (ids are shortened). What it does, all in test mode:
//   1. creates a clearly test-only monthly plan (1.00 INR, named "TEST ONLY") unless RAZORPAY_LIVE_PLAN_ID names one,
//      fetches it back and checks it the way the api does (period, interval, INR, amount);
//   2. creates a subscription on it with our notes, fetches it, checks its plan id, status and notes;
//   3. lists its invoices (none yet), checks the checkout signature path (HMAC-SHA256 of payment_id|subscription_id
//      under the key secret, constant-time) both ways, and a webhook signature both ways;
//   4. cancels the subscription (clean-up) and fetches it again.
// Exit 0 when every check passed.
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
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const keyId = env.RAZORPAY_KEY_ID;
const keySecret = env.RAZORPAY_KEY_SECRET;
if (!keyId || !keySecret) {
  console.error('the env file must hold RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
  process.exit(2);
}
if (!keyId.startsWith(['rzp', 'test', ''].join('_'))) {
  console.error('refused: the key id is not a TEST key');
  process.exit(2);
}

const billing = await import('../dist/billing/index.js');
const { OutboundPolicy } = await import('../dist/outbound/index.js');
const { RazorpayApi, planMatches, verifyCheckoutSignature, verifyWebhookSignature, hmacHex } =
  billing;

const api = new RazorpayApi({
  baseUrl: 'https://api.razorpay.com',
  keyId,
  keySecret,
  policy: new OutboundPolicy(''),
  timeoutMs: 20_000,
  retryDelayMs: 500,
});
const short = (id) => (typeof id === 'string' ? `${id.slice(0, 6)}...${id.slice(-3)}` : String(id));
let failures = 0;
const check = (label, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  (${extra})` : ''}`);
  if (!ok) failures++;
};

try {
  let planId = process.env.RAZORPAY_LIVE_PLAN_ID;
  if (!planId) {
    const created = await api.createPlan({
      period: 'monthly',
      amount: 100,
      currency: 'INR',
      name: 'TEST ONLY - Asset Tracker live check',
      description: 'Test mode only: created by scripts/razorpay-live-test.mjs',
      notes: { source: 'razorpay-live-test', test_only: 'yes' },
    });
    planId = created.id;
    check(
      'create plan (test mode, 1.00 INR monthly)',
      /^plan_/.test(created.id),
      short(created.id),
    );
  }
  const plan = await api.fetchPlan(planId);
  check(
    'fetch plan',
    plan.id === planId,
    `${plan.period}, every ${plan.interval}, ${plan.item?.currency}`,
  );
  check('plan matches its setting (monthly, 1, INR, amount > 0)', planMatches(plan, 'monthly'));
  check('a yearly setting would refuse it', !planMatches(plan, 'yearly'));

  const notes = {
    checkout_id: '0193c1a0-0000-7000-8000-00000000live',
    plan: 'starter',
    interval: 'monthly',
  };
  const sub = await api.createSubscription({ planId, totalCount: 12, notes });
  check(
    'create subscription',
    /^sub_/.test(sub.id) && sub.status === 'created',
    `${short(sub.id)}, ${sub.status}`,
  );
  check(
    'subscription has a short_url (Razorpay hosted page)',
    typeof sub.short_url === 'string' && sub.short_url.startsWith('https://'),
  );
  const fetched = await api.fetchSubscription(sub.id);
  check('fetch subscription: same plan id', fetched.plan_id === planId);
  check(
    'fetch subscription: notes kept',
    !Array.isArray(fetched.notes) && fetched.notes?.checkout_id === notes.checkout_id,
  );
  check(
    'fetch subscription: unix times or null',
    fetched.current_end === null || typeof fetched.current_end === 'number',
    `current_end=${fetched.current_end}`,
  );

  const invoices = await api.listInvoices(sub.id);
  check(
    'list invoices of a new subscription',
    Array.isArray(invoices),
    `${invoices.length} invoice(s)`,
  );

  const paymentId = 'pay_LIVECHECK00001';
  const good = hmacHex(keySecret, `${paymentId}|${sub.id}`);
  check(
    'checkout signature: ours verifies',
    verifyCheckoutSignature(keySecret, paymentId, sub.id, good),
  );
  check(
    'checkout signature: another subscription id is refused',
    !verifyCheckoutSignature(keySecret, paymentId, 'sub_SOMEONEELSE01', good),
  );
  check(
    'checkout signature: a flipped digit is refused',
    !verifyCheckoutSignature(
      keySecret,
      paymentId,
      sub.id,
      (good[0] === 'a' ? 'b' : 'a') + good.slice(1),
    ),
  );
  const body = JSON.stringify({
    event: 'subscription.charged',
    payload: { subscription: { entity: { id: sub.id } } },
  });
  const whSecret = 'live-check-webhook-secret';
  check(
    'webhook signature: verifies over the raw body',
    verifyWebhookSignature(whSecret, body, hmacHex(whSecret, body)),
  );
  check(
    'webhook signature: one changed byte is refused',
    !verifyWebhookSignature(whSecret, body + ' ', hmacHex(whSecret, body)),
  );

  const cancelled = await api.cancelSubscription(sub.id, false);
  check('cancel subscription (clean-up)', cancelled.status === 'cancelled', cancelled.status);
  try {
    await api.fetchSubscription('sub_DOESNOTEXIST0');
    check('an unknown subscription is a 4xx', false);
  } catch (err) {
    check(
      'an unknown subscription is a 4xx',
      err.status >= 400 && err.status < 500,
      `HTTP ${err.status}`,
    );
  }
} catch (err) {
  console.error(`error: ${err?.status ?? ''} ${err?.providerMessage ?? err?.message ?? err}`);
  failures++;
}
console.log(
  failures === 0 ? '\nall Razorpay test-mode checks passed' : `\n${failures} check(s) failed`,
);
process.exit(failures === 0 ? 0 : 1);
