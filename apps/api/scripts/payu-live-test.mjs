// Opt-in check against PayU India's TEST environment (test.payu.in; ED-85 phase 2). Never part of CI or the e2e
// suites: committed tests use the fake PayU server (test/support/fake-payu.ts). Run it by hand after `pnpm build`:
//
//   PAYU_LIVE_TEST=1 PAYU_ENV_FILE=/path/outside/the/repo/payu-test.env node scripts/payu-live-test.mjs
//
// The env file holds PAYU_MERCHANT_KEY and PAYU_SALT of a PayU TEST account (Dashboard > Test mode > Developer > API
// keys); it is read here at run time and nothing of it is printed. Everything goes to test.payu.in only (the live
// hosts are never called). What it does, through the api's own PayU adapter (`PayuAdapter`, dist/billing):
//   1. the connection test (`verify_payment` of a txnid nobody used: an authenticated read);
//   2. the hosted checkout form of a first payment with a standing instruction (si=1, si_details), POSTED to
//      https://test.payu.in/_payment as a browser would: PayU must accept the request hash (a wrong one is a
//      descriptive hash error in the test environment) and answer its payment page;
//   3. the same form with one character of the hash flipped: PayU must refuse it;
//   4. the reverse hash of an answer accepted and refused (no network);
//   5. PayU's answers to a pre-debit notification, a refund and a revoke for ids that do not exist: refused with
//      PayU's own message (not "Invalid Hash."): the command hashes are right.
// No money moves: nobody pays the test form. Exit 0 when every check passed. Not checked here (needs a test payment
// by hand on PayU's page with a test card or test@upi): the answer posted back, a real mandate, a debit.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

if (process.env.PAYU_LIVE_TEST !== '1') {
  console.log(
    'skipped: set PAYU_LIVE_TEST=1 and PAYU_ENV_FILE to run the PayU test-environment check',
  );
  process.exit(0);
}
const file = process.env.PAYU_ENV_FILE;
if (!file) {
  console.error('PAYU_ENV_FILE is required');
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
const merchantKey = env.PAYU_MERCHANT_KEY;
const salt = env.PAYU_SALT;
if (!merchantKey || !salt) {
  console.error('the env file must hold PAYU_MERCHANT_KEY and PAYU_SALT');
  process.exit(2);
}

const { PayuAdapter, PayuError, VerificationError } = await import('../dist/billing/index.js');
const { responseHash } = await import('../dist/billing/payu/hashes.js');
const adapter = new PayuAdapter({
  merchantKey,
  salt,
  mode: 'test',
  returnUrl: (id) => `https://example.org/v1/billing/checkout-return/${id}`,
  timeoutMs: 20_000,
  inrAutoDebitLimit: 1_500_000,
  retryDelayMs: 500,
});
let failures = 0;
const check = (label, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  (${extra})` : ''}`);
  if (!ok) failures++;
};
/** PayU's answer to a form, shortened and without anything posted (never the hash or the key). */
const gist = (text) =>
  text
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

try {
  const conn = await adapter.testConnection();
  check(
    'connection test (verify_payment, an authenticated read)',
    conn.ok === true,
    conn.ok ? '' : conn.error,
  );

  const started = await adapter.createCheckout({
    paymentId: crypto.randomUUID(),
    subscriptionRef: 'sub_livecheck',
    amount: 100,
    currency: 'INR',
    description: 'TEST ONLY Asset Tracker live check',
    payer: { name: 'Live Check', email: 'live-check@example.org', contact: '9000090000' },
    mandate: {
      maxAmount: 100,
      frequency: 'monthly',
      expireAt: Math.floor(Date.now() / 1000) + 365 * 86_400,
    },
    customerId: null,
    notes: {},
  });
  const form = started.kind === 'browser' ? started.checkout.form : null;
  check(
    'the hosted checkout form (test.payu.in, si=1)',
    !!form && form.action === 'https://test.payu.in/_payment' && form.fields.si === '1',
  );
  const post = async (fields) => {
    const res = await fetch(form.action, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
      redirect: 'manual',
    });
    const text = await res.text().catch(() => '');
    return { status: res.status, location: res.headers.get('location') ?? '', text };
  };
  // PayU's test environment answers a wrong hash with HTTP 200 and "incorrectly calculated hash parameter" (it then
  // prints the expected formula WITH the salt: never print more than the first words)
  const hashError = (r) => /hash|checksum/i.test(`${r.location} ${gist(r.text)}`);
  const accepted = await post(form.fields);
  check(
    'PayU accepts the request hash (its payment page, no hash error)',
    accepted.status < 400 && !hashError(accepted),
    `HTTP ${accepted.status}${hashError(accepted) ? ': a hash error' : ''}`,
  );
  const flipped = {
    ...form.fields,
    hash: (form.fields.hash[0] === 'a' ? 'b' : 'a') + form.fields.hash.slice(1),
  };
  const refused = await post(flipped);
  check(
    'PayU refuses a flipped hash',
    refused.status >= 400 || hashError(refused),
    `HTTP ${refused.status}`,
  );

  const answer = {
    key: merchantKey,
    txnid: started.providerOrderId,
    amount: '1.00',
    productinfo: form.fields.productinfo,
    firstname: form.fields.firstname,
    email: form.fields.email,
    udf1: form.fields.udf1,
    udf2: form.fields.udf2,
    status: 'success',
  };
  answer.hash = responseHash(salt, answer);
  // past the hash: PayU reports no such transaction (nobody paid)
  let reason = '';
  try {
    await adapter.verifyCheckout(
      { providerOrderId: started.providerOrderId, amount: 100, currency: 'INR' },
      answer,
    );
  } catch (err) {
    reason = err instanceof VerificationError ? err.reason : 'other';
  }
  // the form posted above made PayU record our txnid, unpaid
  check(
    'reverse hash accepted, then verify_payment of our txnid (not paid)',
    ['status_not_found', 'status_pending', 'status_failure'].includes(reason),
    reason,
  );
  reason = '';
  try {
    await adapter.verifyCheckout(
      { providerOrderId: started.providerOrderId, amount: 100, currency: 'INR' },
      { ...answer, amount: '2.00' },
    );
  } catch (err) {
    reason = err instanceof VerificationError ? err.reason : 'other';
  }
  check('reverse hash refused for another amount', reason === 'signature', reason);

  const pre = await adapter.api
    .preDebit({
      authpayuid: '1',
      requestId: `atlc${randomBytes(6).toString('hex')}`,
      debitDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      amount: '1.00',
      invoiceDisplayNumber: `atlc${randomBytes(6).toString('hex')}`,
    })
    .catch((err) => ({
      ok: false,
      message: err instanceof PayuError ? err.providerMessage : 'error',
    }));
  check(
    'pre_debit_SI of an unknown mandate: refused by PayU, not by the hash',
    !pre.ok && !/invalid hash/i.test(pre.message),
    pre.ok ? 'accepted?' : pre.message,
  );
  let refund = '';
  try {
    await adapter.api.refund('1', `rf${randomBytes(6).toString('hex')}`, '1.00');
  } catch (err) {
    refund = err instanceof PayuError ? err.providerMessage : 'error';
  }
  check(
    'refund of an unknown payment: refused by PayU, not by the hash',
    refund !== '' && !/invalid hash/i.test(refund),
    refund,
  );
  const revoke = await adapter.api
    .revokeMandate('1', `atlc${randomBytes(6).toString('hex')}`, false)
    .catch((err) => ({
      ok: false,
      message: err instanceof PayuError ? err.providerMessage : 'error',
    }));
  check(
    'mandate_revoke of an unknown mandate: refused by PayU, not by the hash',
    !revoke.ok && !/invalid hash/i.test(revoke.message),
    revoke.ok ? 'accepted?' : revoke.message,
  );
} catch (err) {
  // never the salt: the adapter's errors carry PayU's own message only
  console.error(`FAIL  unexpected: ${err instanceof Error ? err.message : String(err)}`);
  failures++;
}
console.log(failures === 0 ? 'all checks passed' : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
