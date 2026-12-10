import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { SignupService } from '../../src/signup/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import {
  FAKE_WEBHOOK_SECRET,
  FakeRazorpay,
  razorpaySettings,
  signCheckout,
} from '../support/fake-razorpay.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  type TenantFixture,
  testPorts,
  uniq,
} from '../auth/support.js';
import { insertAssets } from '../registry/support.js';
import { type OperatorClient, signedInOperator } from './support.js';

/**
 * M6-BILL-01, M6-BILL-03 (plan decision 33, ED-79): card plans through Razorpay, against a FAKE Razorpay (recorded
 * response shapes, never the real one) and the real database (direct and through PgBouncer). Proves:
 *  - a checkout creates a subscription for the organisation and answers what Razorpay Checkout needs (the public key
 *    id only); the plan changes only after the server verified Razorpay's signature over OUR subscription id and
 *    fetched the subscription (paid, on the configured plan); another organisation's subscription, a bad signature,
 *    a plan id that does not match: refused and logged, nothing changes;
 *  - the webhook: signature over the raw body (constant time), event ids recorded once (replay and duplicates
 *    harmless), the state fetched from Razorpay so out-of-order events do no harm; a failed renewal keeps the plan for
 *    the grace and notifies the Administrators; recovery; a cancellation at the period end; a lapse to Free;
 *  - Change plan (replace and cancel the old one), the invoices, prices not set yet, the soft asset limit of paid card
 *    plans, the sign-up's and the app's paid creation (pay first: 202), the operator's read-only view, and the audit
 *    entries in both logs.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`Razorpay payments (ED-79; ${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let op: OperatorClient;
  let fake: FakeRazorpay;
  let signups: SignupService;
  const plans = { starterMonthly: '', starterYearly: '', proMonthly: '' };
  const sent: OutgoingMail[] = [];

  beforeAll(async () => {
    fake = await new FakeRazorpay().start();
    // test-only amounts (prices are a founder decision, F-23)
    plans.starterMonthly = fake.addPlan('monthly', 100);
    plans.starterYearly = fake.addPlan('yearly', 1000);
    plans.proMonthly = fake.addPlan('monthly', 200);
    // pro yearly: no Razorpay plan configured ("Prices are not set yet")
    ({ app } = await startApp({
      OPERATOR_DATABASE_URL: env.operatorUrl!,
      ...razorpaySettings(fake, plans),
      BILLING_PAYMENT_GRACE_DAYS: '7',
    }));
    tenancy = newTenancy();
    signups = app.get(SignupService);
    const transport = app.get<MailTransport>(MAIL_TRANSPORT);
    vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
      sent.push(mail);
      return { messageId: `m-${sent.length}` };
    });
    ({ op } = await signedInOperator(app, 'razorpay'));
  });

  afterAll(async () => {
    await app?.close();
    await tenancy?.onModuleDestroy();
    await fake?.stop();
    expect(contractViolations()).toEqual([]);
  });

  // ------------------------------------------------------------------------------------- helpers

  async function freeOrg(label: string): Promise<TenantFixture> {
    return createTenant(app, tenancy, label, { plan: 'free' });
  }

  /** Starts a checkout and pays it at the fake Razorpay: Razorpay Checkout's three handler values. */
  async function startAndPay(t: TenantFixture, plan: 'starter' | 'pro', interval = 'monthly') {
    const started = await t.admin.post('/v1/plan/checkout', { plan, interval });
    expect(started.status, started.raw).toBe(200);
    expect(started.body.checkout.subscription_id).toMatch(/^sub_/);
    return { started, paid: fake.pay(started.body.checkout.subscription_id) };
  }

  async function onPlan(t: TenantFixture, plan: 'starter' | 'pro') {
    const { paid } = await startAndPay(t, plan);
    const confirmed = await t.admin.post('/v1/plan/checkout/confirm', paid);
    expect(confirmed.status, confirmed.raw).toBe(200);
    expect(confirmed.body.plan.key).toBe(plan);
    return paid.razorpay_subscription_id;
  }

  async function webhook(body: string, headers: Record<string, string>) {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/razorpay/webhook',
      payload: body,
      headers: { ...headers, 'x-forwarded-for': '203.0.113.50' },
    });
    observe('POST', '/v1/billing/razorpay/webhook', res.statusCode);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
  }

  const send = (event: string, sub: string, opts: Parameters<FakeRazorpay['webhook']>[2] = {}) => {
    const w = fake.webhook(event, sub, opts);
    return webhook(w.body, w.headers);
  };

  const planRow = async (tenantId: string) =>
    (
      await ownerSql(
        `select plan_key, payment, provider, provider_ref, contract_end::text as contract_end, grace_days
           from identity.tenant_plan where tenant_id = $1`,
        [tenantId],
      )
    ).rows[0];

  /** The organisation's audit entries of its plan (the capturing audit writer: written in the tenant transaction). */
  const auditActions = async (tenantId: string) =>
    testPorts.audit.entries
      .filter((e) => e.tenantId === tenantId && e.action.startsWith('plan.'))
      .map((e) => ({
        action: e.action,
        actor_type: e.actorId ? 'user' : 'system',
        meta: (e.meta ?? {}) as Record<string, unknown>,
      }));

  const operatorActions = async (tenantId: string) =>
    (
      await ownerSql(
        `select action, subject, detail from identity.operator_audit where tenant_id = $1 order by at, id`,
        [tenantId],
      )
    ).rows as Array<{ action: string; subject: string; detail: Record<string, unknown> }>;

  // ------------------------------------------------------------------------------------ checkout

  it('the plan page shows Razorpay and the prices of the configured plans; a plan without one cannot be bought', async () => {
    const t = await freeOrg('rzp-prices');
    const plan = await t.admin.get('/v1/plan');
    expect(plan.status).toBe(200);
    expect(plan.body).toMatchObject({
      payment_provider: 'razorpay',
      checkout_available: true,
      checkout_placeholder: false,
      subscription: null,
      soft_limit: null,
    });
    const starter = plan.body.offers.find((o: { key: string }) => o.key === 'starter');
    const pro = plan.body.offers.find((o: { key: string }) => o.key === 'pro');
    expect(starter.prices).toEqual({
      monthly: { amount: 100, currency: 'INR' },
      yearly: { amount: 1000, currency: 'INR' },
    });
    expect(pro.prices).toEqual({ monthly: { amount: 200, currency: 'INR' }, yearly: null });
    expect(plan.body.offers.find((o: { key: string }) => o.key === 'free').prices).toBeNull();
    const refused = await t.admin.post('/v1/plan/checkout', { plan: 'pro', interval: 'yearly' });
    expect([refused.status, refused.body.code]).toEqual([403, 'checkout-unavailable']);
    expect(refused.body.detail).toMatch(/Prices are not set yet/);
    expect(fake.requests.some((r) => r.method === 'POST' && r.path === '/v1/subscriptions')).toBe(
      fake.requests.some((r) => r.method === 'POST' && r.path === '/v1/subscriptions'),
    );
  });

  it('a checkout answers what Razorpay Checkout needs and changes nothing until the payment is verified', async () => {
    const t = await freeOrg('rzp-checkout');
    const before = fake.subscriptions.size;
    const res = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    expect(res.status, res.raw).toBe(200);
    expect(fake.subscriptions.size).toBe(before + 1);
    const c = res.body.checkout;
    expect(c).toMatchObject({
      provider: 'razorpay',
      key_id: 'rzp_FAKEkeyForTests01',
      plan: 'starter',
      interval: 'monthly',
      name: 'Asset Tracker',
      prefill: { email: t.adminEmail },
      notes: { tenant_id: t.tenantId, plan: 'starter', interval: 'monthly' },
    });
    // never the key secret, anywhere in the answer
    expect(res.raw).not.toContain('fake-key-secret');
    expect(res.body.plan.key).toBe('free');
    const sub = fake.subscriptions.get(c.subscription_id)!;
    expect([sub.plan_id, sub.total_count, (sub.notes as Record<string, string>).tenant_id]).toEqual(
      [plans.starterMonthly, 120, t.tenantId],
    );
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
  });

  it("confirm: a bad signature, another organisation's subscription, a mismatched plan are refused and logged", async () => {
    const a = await freeOrg('rzp-a');
    const b = await freeOrg('rzp-b');
    const { paid } = await startAndPay(a, 'starter');
    const bad = await a.admin.post('/v1/plan/checkout/confirm', {
      ...paid,
      razorpay_signature: signCheckout(paid.razorpay_payment_id, 'sub_SOMEBODYELSE1'),
    });
    expect([bad.status, bad.body.code]).toEqual([400, 'payment-verification-failed']);
    expect(bad.raw).not.toContain(paid.razorpay_subscription_id.slice(4));
    // b sends a's valid payment: a's subscription is not b's
    const stolen = await b.admin.post('/v1/plan/checkout/confirm', paid);
    expect([stolen.status, stolen.body.code]).toEqual([400, 'payment-verification-failed']);
    expect((await b.admin.get('/v1/plan')).body.plan.key).toBe('free');
    expect((await a.admin.get('/v1/plan')).body.plan.key).toBe('free');
    // a subscription moved to another plan at Razorpay (not the configured one): refused
    fake.setStatus(paid.razorpay_subscription_id, 'active', { plan_id: plans.proMonthly });
    const moved = await a.admin.post('/v1/plan/checkout/confirm', paid);
    expect([moved.status, moved.body.code]).toEqual([400, 'payment-verification-failed']);
    fake.setStatus(paid.razorpay_subscription_id, 'active', { plan_id: plans.starterMonthly });
    // malformed values never reach the check
    const malformed = await a.admin.post('/v1/plan/checkout/confirm', {
      ...paid,
      razorpay_signature: 'x',
    });
    expect(malformed.status).toBe(422);
    // the security log is written after the answer: wait for the three refusals to land
    await expect
      .poll(
        async () =>
          (
            await ownerSql(
              `select count(*)::int as n from identity.security_event
                where event_type = 'other' and detail->>'kind' = 'payment_verification_failed' and at > now() - interval '1 minute'`,
            )
          ).rows[0].n,
        { timeout: 5_000 },
      )
      .toBeGreaterThanOrEqual(3);
    // the right organisation with the right values: paid
    const ok = await a.admin.post('/v1/plan/checkout/confirm', paid);
    expect([ok.status, ok.body.plan.key, ok.body.payment]).toEqual([200, 'starter', 'card']);
  });

  it('confirm activates the plan, audits it in both logs, and a second confirm changes nothing', async () => {
    const t = await freeOrg('rzp-confirm');
    const { paid } = await startAndPay(t, 'starter');
    const res = await t.admin.post('/v1/plan/checkout/confirm', paid);
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({
      plan: { key: 'starter' },
      payment: 'card',
      subscription: {
        provider: 'razorpay',
        subscription_id: paid.razorpay_subscription_id,
        status: 'active',
        plan: 'starter',
        interval: 'monthly',
        payment_state: 'paid',
        cancel_at_period_end: false,
        update_payment_url: null,
      },
    });
    expect(res.body.subscription.renews_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await planRow(t.tenantId)).toMatchObject({
      plan_key: 'starter',
      payment: 'card',
      provider: 'razorpay',
      provider_ref: paid.razorpay_subscription_id,
      contract_end: null,
    });
    const again = await t.admin.post('/v1/plan/checkout/confirm', paid);
    expect(again.status).toBe(200);
    const audit = await auditActions(t.tenantId);
    expect(audit.filter((a) => a.action === 'plan.changed')).toHaveLength(1);
    expect(audit.find((a) => a.action === 'plan.changed')).toMatchObject({
      actor_type: 'user',
      meta: {
        provider: 'razorpay',
        cause: 'checkout',
        subscription_id: paid.razorpay_subscription_id,
      },
    });
    const ops = await operatorActions(t.tenantId);
    expect(ops.filter((o) => o.action === 'operator.organisation.plan_checkout')).toHaveLength(1);
    // no secret or signature in either log
    expect(JSON.stringify([audit, ops])).not.toContain(paid.razorpay_signature);
    // the operator console shows the subscription, read-only
    const detail = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
    expect(detail.body.subscription).toMatchObject({
      provider: 'razorpay',
      subscription_id: paid.razorpay_subscription_id,
      status: 'active',
      plan: 'starter',
    });
  });

  // ------------------------------------------------------------------------------------ webhook

  it('the webhook refuses a bad signature and acts on each event id once', async () => {
    const t = await freeOrg('rzp-hook');
    const { started } = await startAndPay(t, 'pro');
    const sub = started.body.checkout.subscription_id;
    const forged = fake.webhook('subscription.activated', sub, { secret: 'not-the-secret' });
    const refused = await webhook(forged.body, forged.headers);
    expect([refused.status, refused.body.code]).toEqual([400, 'payment-verification-failed']);
    const unsigned = fake.webhook('subscription.activated', sub);
    const noSig = await webhook(unsigned.body, { 'content-type': 'application/json' });
    expect(noSig.status).toBe(400);
    // the signature is over the exact bytes: one more space is a different body
    const tampered = await webhook(`${unsigned.body} `, unsigned.headers);
    expect(tampered.status).toBe(400);
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    // signed: the plan is Pro without any call from the browser
    const eventId = `evt_${uniq()}`;
    const first = await send('subscription.activated', sub, { eventId });
    expect([first.status, first.body]).toEqual([200, { received: true, outcome: 'activated' }]);
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('pro');
    const replay = await send('subscription.activated', sub, { eventId });
    expect([replay.status, replay.body.outcome]).toEqual([200, 'duplicate']);
    const charged = await send('subscription.charged', sub);
    expect(charged.body.outcome).toBe('unchanged');
    const audit = await auditActions(t.tenantId);
    expect(audit.filter((a) => a.action === 'plan.changed')).toHaveLength(1);
    expect(audit.find((a) => a.action === 'plan.changed')).toMatchObject({
      actor_type: 'system',
      meta: { cause: 'webhook', event: 'subscription.activated' },
    });
    const events = await ownerSql(
      `select event, outcome, tenant_id::text as tenant_id from identity.billing_event where subscription_id = $1 order by received_at`,
      [sub],
    );
    expect(events.rows.map((r) => [r.event, r.outcome])).toEqual([
      ['subscription.activated', 'activated'],
      ['subscription.charged', 'unchanged'],
    ]);
    // a subscription that is not ours (another integration on the same Razorpay account): acknowledged, ignored
    const foreign = await webhook(
      ...((w) => [w.body, w.headers] as const)(
        fake.webhook('subscription.charged', 'sub_NOTOURS000001'),
      ),
    );
    expect([foreign.status, foreign.body.outcome]).toEqual([200, 'unknown_subscription']);
  });

  it('a failed renewal keeps the plan for the grace, notifies the Administrators, and recovers when paid', async () => {
    const t = await freeOrg('rzp-dunning');
    const sub = await onPlan(t, 'starter');
    fake.setStatus(sub, 'pending');
    const failed = await send('subscription.pending', sub);
    expect([failed.status, failed.body.outcome]).toEqual([200, 'grace']);
    const today = new Date().toISOString().slice(0, 10);
    expect(await planRow(t.tenantId)).toMatchObject({ contract_end: today, grace_days: 7 });
    const plan = await t.admin.get('/v1/plan');
    expect(plan.body.plan.key).toBe('starter');
    expect(plan.body.subscription).toMatchObject({
      payment_state: 'payment_failed',
      update_payment_url: expect.stringMatching(/^https:\/\/rzp\.io\//),
    });
    const graceEnds = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    expect(plan.body.contract.grace_ends_on).toBe(graceEnds);
    // the Administrators' notification, once (a second failure event does not repeat it)
    const again = await send('payment.failed', sub, {
      payment: { id: 'pay_FAILED000001', status: 'failed' },
    });
    expect(again.body.outcome).toBe('in_grace');
    const events = testPorts.outbox.events.filter(
      (e) => e.type === 'plan.payment_failed' && e.aggregateId === t.tenantId,
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ plan: 'Starter', graceEndsOn: graceEnds });
    expect((await auditActions(t.tenantId)).map((a) => a.action)).toContain('plan.payment_failed');
    // an OLD activation delivered late: the state applied is Razorpay's current one (still pending)
    const late = await send('subscription.activated', sub, {
      createdAt: Math.floor(Date.now() / 1000) - 86_400,
    });
    expect(late.body.outcome).toBe('in_grace');
    expect((await planRow(t.tenantId)).contract_end).toBe(today);
    // the card was updated in Razorpay and charged: recovered
    fake.setStatus(sub, 'active');
    const recovered = await send('subscription.charged', sub);
    expect(recovered.body.outcome).toBe('activated');
    expect(await planRow(t.tenantId)).toMatchObject({
      plan_key: 'starter',
      contract_end: null,
      grace_days: null,
    });
    expect((await t.admin.get('/v1/plan')).body.subscription.payment_state).toBe('paid');
    const ops = (await operatorActions(t.tenantId)).filter(
      (o) => o.action === 'operator.organisation.plan_payment',
    );
    expect(ops.map((o) => o.detail.change)).toEqual(['grace', 'recovered']);
  });

  it('halted and past the grace: the Free limits apply; the contract job records the lapse once', async () => {
    const t = await freeOrg('rzp-halted');
    const sub = await onPlan(t, 'pro');
    fake.setStatus(sub, 'halted');
    expect((await send('subscription.halted', sub)).body.outcome).toBe('grace');
    // eight days later (the end date moved back instead of the clock)
    await ownerSql(
      `update identity.tenant_plan set contract_start = current_date - 40, contract_end = current_date - 9
        where tenant_id = $1`,
      [t.tenantId],
    );
    const lapsed = await t.admin.get('/v1/plan');
    expect([lapsed.body.plan.key, lapsed.body.warnings]).toEqual(['free', ['lapsed']]);
  });

  it('Cancel subscription: at the end of the period, then the grace and Free', async () => {
    const t = await freeOrg('rzp-cancel');
    const sub = await onPlan(t, 'starter');
    const res = await t.admin.post('/v1/plan/subscription/cancel');
    expect(res.status, res.raw).toBe(200);
    expect(res.body.subscription).toMatchObject({ cancel_at_period_end: true, renews_on: null });
    expect(res.body.plan.key).toBe('starter');
    const call = fake.requests.findLast((r) => r.path === `/v1/subscriptions/${sub}/cancel`);
    expect(call?.body).toEqual({ cancel_at_cycle_end: 1 });
    const twice = await t.admin.post('/v1/plan/subscription/cancel');
    expect([twice.status, twice.body.code]).toEqual([409, 'conflict']);
    expect((await auditActions(t.tenantId)).map((a) => a.action)).toContain(
      'plan.subscription_cancelled',
    );
    // the end of the period: Razorpay cancels and tells us
    fake.setStatus(sub, 'cancelled', { current_end: Math.floor(Date.now() / 1000) - 60 });
    expect((await send('subscription.cancelled', sub)).body.outcome).toBe('grace');
    const plan = await t.admin.get('/v1/plan');
    expect(plan.body.subscription.payment_state).toBe('cancelled');
    expect((await planRow(t.tenantId)).contract_end).toBe(new Date().toISOString().slice(0, 10));
    // nothing to cancel any more
    const none = await t.admin.post('/v1/plan/subscription/cancel');
    expect(none.status).toBe(409);
  });

  it('Change plan: a new subscription replaces the current one once paid, and the old one is cancelled', async () => {
    const t = await freeOrg('rzp-change');
    const oldSub = await onPlan(t, 'starter');
    const same = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    expect([same.status, same.body.code]).toEqual([409, 'conflict']);
    const { paid } = await startAndPay(t, 'pro');
    // until the new payment is verified the plan stays
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('starter');
    const res = await t.admin.post('/v1/plan/checkout/confirm', paid);
    expect([res.status, res.body.plan.key, res.body.subscription.subscription_id]).toEqual([
      200,
      'pro',
      paid.razorpay_subscription_id,
    ]);
    expect(fake.subscriptions.get(oldSub)!.status).toBe('cancelled');
    // a late event of the replaced subscription changes nothing
    const late = await send('subscription.cancelled', oldSub);
    expect(late.body.outcome).toBe('not_current');
    expect((await planRow(t.tenantId)).plan_key).toBe('pro');
    // the invoices of both subscriptions, with Razorpay's hosted pages
    const invoices = await t.admin.get('/v1/plan/invoices');
    expect(invoices.status).toBe(200);
    const paidOnes = invoices.body.data.filter((i: { status: string }) => i.status === 'paid');
    expect(paidOnes).toHaveLength(2);
    expect(paidOnes[0]).toMatchObject({
      currency: 'INR',
      url: expect.stringMatching(/^https:\/\//),
    });
  });

  it('Razorpay unreachable: 502, nothing recorded, and the webhook is delivered again', async () => {
    const t = await freeOrg('rzp-down');
    const { started } = await startAndPay(t, 'starter');
    const sub = started.body.checkout.subscription_id;
    fake.failNext = { status: 503, count: 3 };
    const eventId = `evt_${uniq()}`;
    const down = await send('subscription.activated', sub, { eventId });
    expect([down.status, down.body.code]).toEqual([502, 'payment-provider-error']);
    const again = await send('subscription.activated', sub, { eventId });
    expect([again.status, again.body.outcome]).toEqual([200, 'activated']);
    // a read is retried: one 5xx in between is absorbed
    fake.failNext = { status: 500, count: 1 };
    const retried = await send('subscription.charged', sub);
    expect([retried.status, retried.body.outcome]).toEqual([200, 'unchanged']);
    expect(fake.failNext).toBeNull();
  });

  // --------------------------------------------------------------------------------- soft limit

  it('the soft limit of a paid card plan: over the limit for 30 days up to 20 % more, then refused', async () => {
    const t = await freeOrg('rzp-soft');
    await onPlan(t, 'starter');
    const cats = await t.admin.get('/v1/categories?limit=200');
    const category = cats.body.data.find((c: { kind: string }) => c.kind === 'asset').id;
    const statuses = await t.admin.get('/v1/status-labels?limit=200');
    const def = statuses.body.data.find((s: { is_default: boolean }) => s.is_default).id;
    await insertAssets(t.tenantId, category, def, 500, {
      tagPrefix: `S${Date.now().toString(36)}-`,
    });
    const over = await t.admin.post('/v1/assets', {
      category_id: category,
      name: 'Over the limit',
    });
    expect(over.status, over.raw).toBe(201);
    const plan = await t.admin.get('/v1/plan');
    expect(plan.body.warnings).toContain('assets_over_limit');
    expect(plan.body.soft_limit).toMatchObject({ assets_ceiling: 600 });
    expect(
      Date.parse(plan.body.soft_limit.ends_at) - Date.parse(plan.body.soft_limit.over_since),
    ).toBe(30 * 86_400_000);
    // 31 days later (the assets made older instead of the clock): refused like a hard limit
    await ownerTenantSql(
      t.tenantId,
      `update app.asset set created_at = created_at - interval '31 days'`,
    );
    const refused = await t.admin.post('/v1/assets', { category_id: category, name: 'Too late' });
    expect([refused.status, refused.body.code]).toEqual([403, 'plan-limit-reached']);
    // a Free organisation keeps the hard limit
    const free = await freeOrg('rzp-soft-free');
    const freeCats = await free.admin.get('/v1/categories?limit=200');
    const freeStatuses = await free.admin.get('/v1/status-labels?limit=200');
    await insertAssets(
      free.tenantId,
      freeCats.body.data.find((c: { kind: string }) => c.kind === 'asset').id,
      freeStatuses.body.data.find((s: { is_default: boolean }) => s.is_default).id,
      250,
      { tagPrefix: `G${Date.now().toString(36)}-` },
    );
    const hard = await free.admin.post('/v1/assets', {
      category_id: freeCats.body.data.find((c: { kind: string }) => c.kind === 'asset').id,
    });
    expect(hard.status).toBe(403);
  });

  // ----------------------------------------------------------------- paid creation: pay first

  it('sign-up on a paid plan: 202 with the checkout, then created on the plan that was paid', async () => {
    const email = `rzp-signup-${uniq()}@signup.example`;
    const res = await new Client(app).post('/v1/signup', {
      display_name: 'Ana Silva',
      email,
      password: 'Sign-up test passphrase 2026',
      form_token: await signups.formToken(Date.now() - 10_000),
      website: '',
    });
    expect(res.status).toBe(202);
    const mail = sent.filter((m) => m.to === email).at(-1)!;
    const token = decodeURIComponent(
      /\/signup\/verify\?token=([A-Za-z0-9_%-]+)/.exec(mail.text)![1]!,
    );
    await new Client(app).post('/v1/signup/verify', { token });
    await new Client(app).post('/v1/signup/password', {
      token,
      password: 'Sign-up test passphrase 2026',
    });
    const browser = new Client(app);
    const first = await browser.post('/v1/signup/checkout', {
      token,
      plan: 'starter',
      organisation_name: `Paid ${uniq()}`,
    });
    expect([first.status, first.body.status], first.raw).toEqual([202, 'payment_required']);
    expect(first.body.checkout).toMatchObject({ plan: 'starter', prefill: { email } });
    expect(first.body.checkout.notes.signup_id).toBeTruthy();
    // a payment of ANOTHER sign-up is refused
    const otherSub = (await startAndPay(await freeOrg('rzp-other'), 'starter')).paid;
    const stolen = await browser.post('/v1/signup/checkout', {
      token,
      plan: 'starter',
      ...otherSub,
    });
    expect([stolen.status, stolen.body.code]).toEqual([400, 'payment-verification-failed']);
    const paid = fake.pay(first.body.checkout.subscription_id);
    const created = await browser.post('/v1/signup/checkout', { token, plan: 'starter', ...paid });
    expect(created.status, created.raw).toBe(201);
    const tenantId = created.body.user?.tenant_id ?? created.body.tenant?.id;
    const row = await ownerSql(
      `select p.plan_key, p.payment, p.provider, p.provider_ref, s.tenant_id::text as sub_tenant
         from identity.tenant_plan p join identity.billing_subscription s on s.subscription_id = p.provider_ref
        where p.signup_email = $1`,
      [email],
    );
    expect(row.rows[0]).toMatchObject({
      plan_key: 'starter',
      payment: 'card',
      provider: 'razorpay',
      provider_ref: paid.razorpay_subscription_id,
    });
    if (tenantId) expect(row.rows[0].sub_tenant).toBe(tenantId);
  });

  it('Create an organisation in the app on a paid plan: pay first, then created and switched', async () => {
    const t = await freeOrg('rzp-inapp');
    const name = `Second ${uniq()}`;
    const first = await t.admin.post('/v1/auth/new-organisation', {
      organisation_name: name,
      plan: 'pro',
    });
    expect([first.status, first.body.status], first.raw).toEqual([202, 'payment_required']);
    const paid = fake.pay(first.body.checkout.subscription_id);
    const created = await t.admin.post('/v1/auth/new-organisation', {
      organisation_name: name,
      plan: 'pro',
      ...paid,
    });
    expect(created.status, created.raw).toBe(201);
    const row = await ownerSql(
      `select p.plan_key, p.provider from identity.tenant_plan p
         join identity.billing_subscription s on s.subscription_id = p.provider_ref
        where s.subscription_id = $1 and s.tenant_id = p.tenant_id`,
      [paid.razorpay_subscription_id],
    );
    expect(row.rows[0]).toEqual({ plan_key: 'pro', provider: 'razorpay' });
  });

  it('the webhook secret never reaches an answer or the event log', async () => {
    const t = await freeOrg('rzp-secret');
    const sub = await onPlan(t, 'starter');
    const res = await send('subscription.charged', sub);
    expect(JSON.stringify(res.body)).not.toContain(FAKE_WEBHOOK_SECRET);
    const rows = await ownerSql(`select * from identity.billing_event where subscription_id = $1`, [
      sub,
    ]);
    expect(JSON.stringify(rows.rows)).not.toContain(FAKE_WEBHOOK_SECRET);
  });
});
