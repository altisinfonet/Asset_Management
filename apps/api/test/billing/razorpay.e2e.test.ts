import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BillingEngine } from '../../src/billing/index.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { SignupService } from '../../src/signup/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { FakeRazorpay, razorpaySettings, signOrder } from '../support/fake-razorpay.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  startApp,
  type TenantFixture,
  uniq,
} from '../auth/support.js';
import { operatorCode, signedInOperator } from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** This suite's routing country (its rule never matches the other suites' checkouts). */
const COUNTRY = 'XR';

/**
 * Razorpay through RECURRING PAYMENTS (ED-85; no Razorpay Subscriptions or Plans), against a FAKE Razorpay (recorded
 * response shapes, never the real one) and the real database (direct and through PgBouncer): the provider added in
 * the operator console (keys encrypted) and its connection test; the checkout (a customer, an order with a mandate
 * token, Razorpay Checkout's values); the confirmation verified on the server (the signature over OUR order id, the
 * payment fetched: our amount, captured); the renewal as a recurring payment on the token, completed by the signed
 * webhook or by polling; a failed renewal; a yearly renewal approved by the customer (never auto-debited above
 * INR 15,000); the webhook's signature and per-provider replay safety; the sign-up's and the app's paid creation (pay
 * first: 202); Razorpay unreachable; no secret ever answered.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `Razorpay recurring payments (ED-85; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let fake: FakeRazorpay;
    let engine: BillingEngine;
    let signups: SignupService;
    let providerId = '';
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      fake = await new FakeRazorpay().start();
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ...razorpaySettings(fake),
        BILLING_DEFAULT_COUNTRY: COUNTRY,
        BILLING_SUPPLIER_STATE_CODE: '19',
        ENTITLEMENTS_CACHE_SECONDS: '0',
      }));
      tenancy = newTenancy();
      engine = app.get(BillingEngine);
      signups = app.get(SignupService);
      const transport = app.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        sent.push(mail);
        return { messageId: `m-${sent.length}` };
      });
      // the operator adds Razorpay in the console, tests it, routes this suite's country to it, enables it
      const { op, creds } = await signedInOperator(app, 'razorpay');
      const added = await op.post('/v1/operator/payment-providers', {
        kind: 'razorpay',
        label: `Razorpay test ${uniq()}`,
        key_id: fake.keyId,
        secrets: { key_secret: fake.keySecret, webhook_secret: fake.webhookSecret },
        code: operatorCode(creds, 0),
      });
      if (added.status !== 201) throw new Error(`provider not added: ${added.raw}`);
      providerId = added.body.id;
      const tested = await op.post(`/v1/operator/payment-providers/${providerId}/test`);
      if (!tested.body.last_test?.ok) throw new Error(`connection test failed: ${tested.raw}`);
      await ownerSql(
        `insert into identity.payment_route (id, position, provider_id, currency, country, updated_by)
       values (gen_random_uuid(), coalesce((select max(position) from identity.payment_route), 0) + 1, $1, null, $2, 'test')`,
        [providerId, COUNTRY],
      );
      const enabled = await op.post(`/v1/operator/payment-providers/${providerId}/enable`);
      if (enabled.status !== 200) throw new Error(`not enabled: ${enabled.raw}`);
    });

    afterAll(async () => {
      // the provider leaves with the suite (the next run, and the other suites' routing, never see it)
      if (providerId) {
        await ownerSql(`delete from identity.payment_route where provider_id = $1`, [providerId]);
        await ownerSql(
          `update identity.payment_provider set status = 'disabled', secret_ciphertext = null, removed_at = now()
          where id = $1`,
          [providerId],
        );
      }
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      await fake?.stop();
      expect(contractViolations()).toEqual([]);
    });

    // ------------------------------------------------------------------------------------- helpers

    const freeOrg = (label: string): Promise<TenantFixture> =>
      createTenant(app, tenancy, label, { plan: 'free' });

    async function startCheckout(t: TenantFixture, plan: 'starter' | 'pro', interval = 'monthly') {
      const started = await t.admin.post('/v1/plan/checkout', {
        plan,
        interval,
        phone: '+919000090000',
      });
      expect(started.status, started.raw).toBe(200);
      return started.body.checkout;
    }

    async function onPlan(t: TenantFixture, plan: 'starter' | 'pro', interval = 'monthly') {
      const checkout = await startCheckout(t, plan, interval);
      const paid = fake.pay(checkout.order_id);
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect(confirmed.body.plan.key).toBe(plan);
      return { checkout, paid, plan: confirmed.body };
    }

    async function webhook(
      body: string,
      headers: Record<string, string>,
      url = `/v1/billing/webhooks/${providerId}`,
    ) {
      const res = await app.inject({
        method: 'POST',
        url,
        payload: body,
        headers: { ...headers, 'x-forwarded-for': '203.0.113.50' },
      });
      observe('POST', url, res.statusCode);
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
    }

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select s.id::text as id, s.reference, s.status, s.current_period_start, s.current_period_end, s.next_charge_at,
                s.renewal_attempts, m.provider_token_id as token, m.provider_customer_id as customer, m.method,
                m.max_amount::int as max_amount
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
           left join identity.payment_mandate m on m.id = s.mandate_id
          where s.tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];

    // ------------------------------------------------------------------------------------ the tests

    it('the connection test refuses wrong keys', async () => {
      const { op, creds } = await signedInOperator(app, 'razorpay-bad');
      const bad = await op.post('/v1/operator/payment-providers', {
        kind: 'razorpay',
        label: 'Wrong keys',
        key_id: fake.keyId,
        secrets: { key_secret: 'not-the-key-secret-x', webhook_secret: fake.webhookSecret },
        code: operatorCode(creds, 0),
      });
      expect(bad.status, bad.raw).toBe(201);
      expect(bad.body.mode).toBe('test');
      const tested = await op.post(`/v1/operator/payment-providers/${bad.body.id}/test`);
      expect(tested.body.last_test).toMatchObject({
        ok: false,
        error: 'Razorpay refused the key id or key secret.',
      });
      expect((await op.post(`/v1/operator/payment-providers/${bad.body.id}/enable`)).status).toBe(
        409,
      );
      const malformed = await op.post('/v1/operator/payment-providers', {
        kind: 'razorpay',
        label: 'Malformed',
        key_id: 'not-a-key-id',
        secrets: { key_secret: fake.keySecret, webhook_secret: fake.webhookSecret },
        code: operatorCode(creds, 1),
      });
      expect(malformed.status).toBe(422);
      expect((await op.del(`/v1/operator/payment-providers/${bad.body.id}`)).status).toBe(204);
    });

    it('a checkout answers what Razorpay Checkout needs (an order with a mandate) and changes nothing yet', async () => {
      const t = await freeOrg('rzp-checkout');
      const checkout = await startCheckout(t, 'starter');
      expect(checkout).toMatchObject({
        provider: 'razorpay',
        provider_id: providerId,
        key_id: fake.keyId,
        recurring: true,
        amount: 412_882,
        currency: 'INR',
        plan: 'starter',
        interval: 'monthly',
        name: 'Asset Tracker',
      });
      expect(checkout.order_id).toMatch(/^order_/);
      expect(checkout.customer_id).toMatch(/^cust_/);
      expect(checkout.subscription_id).toMatch(/^sub_[0-9a-f]{32}$/);
      const order = fake.orders.get(checkout.order_id)!;
      expect(order).toMatchObject({
        amount: 412_882,
        currency: 'INR',
        customer_id: checkout.customer_id,
        payment_capture: true,
      });
      expect(order.token).toMatchObject({ max_amount: 412_882, frequency: 'monthly' });
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
      // no Razorpay Subscriptions or Plans are used any more
      expect(
        fake.requests.some(
          (r) => r.path.startsWith('/v1/subscriptions') || r.path.startsWith('/v1/plans'),
        ),
      ).toBe(false);
    });

    it('card or UPI AutoPay is chosen before the order (0.7.1): the order carries the method; a restricted provider refuses the other', async () => {
      const t = await freeOrg('rzp-method');
      // "Card or UPI" (no restriction): both offered
      expect((await t.admin.get('/v1/plan')).body.payment_methods).toEqual(['card', 'upi']);
      const card = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        method: 'card',
        phone: '+919000090000',
      });
      expect(card.status, card.raw).toBe(200);
      expect(fake.orders.get(card.body.checkout.order_id)).toMatchObject({ method: 'card' });
      const upi = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'upi' });
      expect(upi.status, upi.raw).toBe(200);
      expect(fake.orders.get(upi.body.checkout.order_id)).toMatchObject({ method: 'upi' });
      // a card e-mandate needs a mobile number: nothing is recorded without one
      const before = fake.orders.size;
      const noPhone = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'card' });
      expect([noPhone.status, noPhone.body.code]).toEqual([422, 'validation']);
      expect(noPhone.body.errors).toEqual([
        expect.objectContaining({ pointer: '/phone', code: 'phone-required' }),
      ]);
      expect(fake.orders.size).toBe(before);
      // paid by UPI AutoPay: the saved payment method is the UPI mandate
      const paid = fake.pay(upi.body.checkout.order_id);
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: upi.body.checkout.checkout_id,
        ...paid,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect((await subscriptionOf(t.tenantId)).method).toBe('upi');
      expect(confirmed.body.subscription.payment_methods).toEqual(['card', 'upi']);

      // the operator restricts the first payment to UPI AutoPay: one method, the other refused
      const { op } = await signedInOperator(app, 'razorpay-method');
      const restrict = async (method: 'card' | 'upi' | null) => {
        const res = await op.patch(`/v1/operator/payment-providers/${providerId}`, {
          settings: { method },
        });
        expect(res.status, res.raw).toBe(200);
      };
      await restrict('upi');
      try {
        const u = await freeOrg('rzp-method-upi');
        expect((await u.admin.get('/v1/plan')).body.payment_methods).toEqual(['upi']);
        const other = await u.admin.post('/v1/plan/checkout', {
          plan: 'pro',
          method: 'card',
          phone: '+919000090000',
        });
        expect([other.status, other.body.code]).toEqual([422, 'validation']);
        expect(other.body.errors).toEqual([
          expect.objectContaining({ pointer: '/method', code: 'method-unavailable' }),
        ]);
        const ok = await u.admin.post('/v1/plan/checkout', { plan: 'pro', method: 'upi' });
        expect(ok.status, ok.raw).toBe(200);
        expect(fake.orders.get(ok.body.checkout.order_id)).toMatchObject({ method: 'upi' });
        // an older client without a method: the provider's one method
        const old = await u.admin.post('/v1/plan/checkout', {
          plan: 'pro',
          phone: '+919000090000',
        });
        expect(fake.orders.get(old.body.checkout.order_id)).toMatchObject({ method: 'upi' });
      } finally {
        await restrict(null);
      }
    });

    it("confirm: a bad signature and another organisation's checkout are refused; a good one activates once", async () => {
      const t = await freeOrg('rzp-confirm');
      const checkout = await startCheckout(t, 'starter');
      const paid = fake.pay(checkout.order_id);
      const forged = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
        razorpay_signature: signOrder(
          checkout.order_id,
          paid.razorpay_payment_id,
          'another-secret-value',
        ),
      });
      expect([forged.status, forged.body.code]).toEqual([400, 'payment-verification-failed']);
      const other = await freeOrg('rzp-confirm-other');
      const stolen = await other.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
      });
      expect([stolen.status, stolen.body.code]).toEqual([400, 'payment-verification-failed']);
      // the order id alone finds it too (Razorpay's three values, as 0.6.x pages sent them plus the order)
      const ok = await t.admin.post('/v1/plan/checkout/confirm', paid);
      expect(ok.status, ok.raw).toBe(200);
      expect(ok.body.plan.key).toBe('starter');
      expect(ok.body.subscription).toMatchObject({
        provider: 'razorpay',
        status: 'active',
        payment_method: 'Visa ending 1111',
      });
      const sub = await subscriptionOf(t.tenantId);
      expect(sub).toMatchObject({
        status: 'active',
        customer: checkout.customer_id,
        method: 'card',
        max_amount: 412_882,
      });
      expect(sub.token).toMatch(/^token_/);
      const again = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
      });
      expect(again.status).toBe(200);
      const invoices = await ownerSql(
        `select count(*)::int as n from identity.billing_invoice where tenant_id = $1`,
        [t.tenantId],
      );
      expect(invoices.rows[0].n).toBe(1);
      const audit = await ownerSql(
        `select action from identity.operator_audit where tenant_id = $1 and action = 'operator.organisation.plan_checkout'`,
        [t.tenantId],
      );
      expect(audit.rows).toHaveLength(1);
    });

    it('a renewal is a recurring payment on the token, asked 48 hours ahead; the signed webhook completes it once', async () => {
      const t = await freeOrg('rzp-renew');
      await onPlan(t, 'starter');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      const recurring = fake.requests.filter(
        (r) => r.path === '/v1/payments/create/recurring' && r.body?.token === sub.token,
      );
      expect(recurring).toHaveLength(1);
      expect(recurring[0]!.body).toMatchObject({
        amount: 412_882,
        currency: 'INR',
        customer_id: sub.customer,
        recurring: true,
      });
      const pay = await ownerSql(
        `select provider_payment_id from identity.billing_payment where subscription_id = $1 and status = 'pending'`,
        [sub.id],
      );
      const paymentId = pay.rows[0].provider_payment_id as string;
      // not paid yet: the plan page says a renewal is in progress
      expect((await t.admin.get('/v1/plan')).body.subscription.renewal_in_progress).toBe(true);
      // Razorpay debits after the pre-debit notification and posts payment.captured
      const captured = fake.settle(paymentId, 'captured');
      const event = fake.webhook('payment.captured', { payment: captured });
      expect(
        (await webhook(event.body, { ...event.headers, 'x-razorpay-signature': '0'.repeat(64) }))
          .status,
      ).toBe(400);
      const res = await webhook(event.body, event.headers);
      expect(res.body).toEqual({ received: true, outcome: 'paid' });
      expect((await webhook(event.body, event.headers)).body.outcome).toBe('duplicate');
      const renewed = await subscriptionOf(t.tenantId);
      expect(renewed.current_period_start.getTime()).toBe(end.getTime());
      // a second scheduler run asks nothing more
      await engine.runRenewals(new Date(end.getTime() - 46 * HOUR), { only: [sub.id] });
      expect(
        fake.requests.filter(
          (r) => r.path === '/v1/payments/create/recurring' && r.body?.token === sub.token,
        ),
      ).toHaveLength(1);
    });

    it('a renewal settled without a webhook is found by polling; a failed one is tried again', async () => {
      const t = await freeOrg('rzp-poll');
      await onPlan(t, 'pro');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      const pay = await ownerSql(
        `select provider_payment_id from identity.billing_payment where subscription_id = $1 and status = 'pending'`,
        [sub.id],
      );
      fake.settle(pay.rows[0].provider_payment_id, 'failed');
      // an hour later the scheduler asks Razorpay: failed, past due, the next attempt 48 hours on
      const r = await engine.runRenewals(new Date(end.getTime() - 45 * HOUR), { only: [sub.id] });
      expect(r.polled).toBe(1);
      const s = await subscriptionOf(t.tenantId);
      expect(s).toMatchObject({ status: 'past_due', renewal_attempts: 1 });
      // Razorpay refuses the next attempt outright (4xx): failed again, at once
      fake.failRecurring = { status: 400, description: 'The token is not active' };
      await engine.runRenewals(new Date(s.next_charge_at.getTime() + 60_000), { only: [sub.id] });
      fake.failRecurring = null;
      expect((await subscriptionOf(t.tenantId)).renewal_attempts).toBe(2);
      const failed = await ownerSql(
        `select failure_reason from identity.billing_payment where subscription_id = $1 and status = 'failed' order by created_at`,
        [sub.id],
      );
      expect(failed.rows.map((x) => x.failure_reason)).toEqual([
        'Payment failed due to insufficient balance',
        'The token is not active',
      ]);
    });

    it('a yearly renewal above INR 15,000 is never auto-debited: the customer approves it in Razorpay Checkout', async () => {
      const t = await freeOrg('rzp-yearly');
      await onPlan(t, 'starter', 'yearly');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 7 * DAY + HOUR), { only: [sub.id] });
      expect(
        fake.requests.some(
          (r) => r.path === '/v1/payments/create/recurring' && r.body?.token === sub.token,
        ),
      ).toBe(false);
      expect((await subscriptionOf(t.tenantId)).status).toBe('pending_approval');
      // the subscription says which methods the approval may use (0.7.1); a card needs a mobile number
      expect((await t.admin.get('/v1/plan')).body.subscription.payment_methods).toEqual([
        'card',
        'upi',
      ]);
      // (0.7.2: the number given at the first checkout is used when the billing details hold none; without any)
      await ownerSql(`update identity.plan_subscription set customer_phone = null where id = $1`, [
        sub.id,
      ]);
      const noPhone = await t.admin.post('/v1/plan/subscription/approve-renewal', {
        method: 'card',
      });
      expect([noPhone.status, noPhone.body.errors?.[0]?.pointer]).toEqual([422, '/phone']);
      const approve = await t.admin.post('/v1/plan/subscription/approve-renewal', {
        method: 'upi',
      });
      expect(approve.status, approve.raw).toBe(200);
      const checkout = approve.body.checkout;
      expect(fake.orders.get(checkout.order_id)).toMatchObject({ method: 'upi' });
      expect(checkout).toMatchObject({
        provider: 'razorpay',
        amount: 4_128_820,
        recurring: true,
        customer_id: sub.customer,
      });
      const paid = fake.pay(checkout.order_id);
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      const after = await subscriptionOf(t.tenantId);
      expect(after.status).toBe('active');
      expect(after.current_period_start.getTime()).toBe(end.getTime());
      // the new approval renewed the mandate: the old token is cancelled at Razorpay
      expect(after.token).not.toBe(sub.token);
      expect(
        (fake.tokens.get(sub.token)!.recurring_details as Record<string, unknown>).status,
      ).toBe('cancelled');
    });

    it('Razorpay unreachable: 502 and the checkout leaves nothing behind', async () => {
      const t = await freeOrg('rzp-down');
      fake.failNext = { status: 503, count: 1 };
      const res = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
      fake.failNext = null;
      expect([res.status, res.body.code]).toEqual([502, 'payment-provider-error']);
      const subs = await ownerSql(
        `select status from identity.plan_subscription where tenant_id = $1`,
        [t.tenantId],
      );
      expect(subs.rows.map((r) => r.status)).toEqual(['abandoned']);
    });

    it('the deprecated webhook URL of 0.6.x still checks the signature (a bad one is 400)', async () => {
      const res = await webhook(
        '{"event":"payment.captured","payload":{}}',
        { 'content-type': 'application/json', 'x-razorpay-signature': '0'.repeat(64) },
        '/v1/billing/razorpay/webhook',
      );
      expect([res.status, res.body.code]).toEqual([400, 'payment-verification-failed']);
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
      expect(first.body.checkout).toMatchObject({
        plan: 'starter',
        provider: 'razorpay',
        prefill: { email },
      });
      expect(first.body.checkout.notes.signup_id).toBeTruthy();
      // a payment of ANOTHER checkout is refused
      const otherCheckout = await startCheckout(await freeOrg('rzp-other'), 'starter');
      const otherPaid = fake.pay(otherCheckout.order_id);
      const stolen = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        checkout_id: otherCheckout.checkout_id,
        ...otherPaid,
      });
      expect([stolen.status, stolen.body.code]).toEqual([400, 'payment-verification-failed']);
      const paid = fake.pay(first.body.checkout.order_id);
      const created = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        checkout_id: first.body.checkout.checkout_id,
        ...paid,
      });
      expect(created.status, created.raw).toBe(201);
      const row = await ownerSql(
        `select p.plan_key, p.payment, p.provider, s.tenant_id::text = p.tenant_id::text as attached,
              (select count(*)::int from identity.billing_invoice i where i.subscription_id = s.id and i.tenant_id = p.tenant_id) as invoices
         from identity.tenant_plan p join identity.plan_subscription s on s.reference = p.provider_ref
        where p.signup_email = $1`,
        [email],
      );
      expect(row.rows[0]).toEqual({
        plan_key: 'starter',
        payment: 'card',
        provider: 'razorpay',
        attached: true,
        invoices: 1,
      });
    });

    it('Create an organisation in the app on a paid plan: pay first, then created and switched', async () => {
      const t = await freeOrg('rzp-inapp');
      const name = `Second ${uniq()}`;
      const first = await t.admin.post('/v1/auth/new-organisation', {
        organisation_name: name,
        plan: 'pro',
      });
      expect([first.status, first.body.status], first.raw).toEqual([202, 'payment_required']);
      const paid = fake.pay(first.body.checkout.order_id);
      const created = await t.admin.post('/v1/auth/new-organisation', {
        organisation_name: name,
        plan: 'pro',
        checkout_id: first.body.checkout.checkout_id,
        ...paid,
      });
      expect(created.status, created.raw).toBe(201);
      const row = await ownerSql(
        `select p.plan_key, p.provider from identity.tenant_plan p
         join identity.plan_subscription s on s.reference = p.provider_ref and s.tenant_id = p.tenant_id
        where s.reference = $1`,
        [first.body.checkout.subscription_id],
      );
      expect(row.rows[0]).toEqual({ plan_key: 'pro', provider: 'razorpay' });
    });

    // ------------------------------------------------- security review of 2026-12-15 (AUDIT B.102)

    it('review 8: a payment refunded, or only authorised, before we confirmed it is not paid', async () => {
      const t = await freeOrg('rzp-rv-status');
      const checkout = await startCheckout(t, 'starter');
      const paid = fake.pay(checkout.order_id);
      const payment = fake.payments.get(paid.razorpay_payment_id)!;
      for (const status of ['refunded', 'authorized']) {
        payment.status = status;
        const res = await t.admin.post('/v1/plan/checkout/confirm', {
          checkout_id: checkout.checkout_id,
          ...paid,
        });
        expect([status, res.status, res.body.code]).toEqual([
          status,
          400,
          'payment-verification-failed',
        ]);
        expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
      }
      payment.status = 'captured';
      const ok = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
      });
      expect(ok.status, ok.raw).toBe(200);
    });

    it('review 5: a late token.confirmed never revives a cancelled mandate (the token is asked of Razorpay)', async () => {
      const t = await freeOrg('rzp-rv-token');
      await onPlan(t, 'starter');
      const sub = await subscriptionOf(t.tenantId);
      const token = fake.tokens.get(sub.token)!;
      // the customer revoked it at the bank: Razorpay says so
      (token.recurring_details as Record<string, unknown>).status = 'cancelled';
      const cancelled = fake.webhook('token.cancelled', { token });
      expect((await webhook(cancelled.body, cancelled.headers)).body.outcome).toBe(
        'mandate_cancelled',
      );
      // a "confirmed" event arriving later (a replay with a new event id: the id header is not signed)
      const late = fake.webhook('token.confirmed', {
        token: { ...token, recurring_details: { status: 'confirmed' } },
      });
      const res = await webhook(late.body, late.headers);
      expect(res.status).toBe(200);
      expect(res.body.outcome).not.toBe('mandate_active');
      // even when Razorpay itself reported it confirmed again: a cancelled mandate stays cancelled
      (token.recurring_details as Record<string, unknown>).status = 'confirmed';
      const again = fake.webhook('token.confirmed', { token });
      expect((await webhook(again.body, again.headers)).body.outcome).toBe(
        'mandate_stays_cancelled',
      );
      const m = await ownerSql(
        `select m.status from identity.payment_mandate m join identity.plan_subscription s on s.mandate_id = m.id
          where s.id = $1`,
        [sub.id],
      );
      expect(m.rows[0].status).toBe('cancelled');
    });

    it('review 3: cancel inside the debit window: the debit Razorpay cannot stop is refunded with a credit note', async () => {
      const t = await freeOrg('rzp-rv-cancel');
      await onPlan(t, 'starter');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      const pending = await ownerSql(
        `select id::text as id, provider_payment_id from identity.billing_payment
          where subscription_id = $1 and status = 'pending'`,
        [sub.id],
      );
      const paymentId = pending.rows[0].provider_payment_id as string;
      const cancel = await t.admin.post('/v1/plan/subscription/cancel');
      expect(cancel.status, cancel.raw).toBe(200);
      expect(cancel.body.subscription.renewal_debit).toBe('refund_when_debited');
      // Razorpay debits it anyway after its pre-debit notification
      const captured = fake.settle(paymentId, 'captured');
      const event = fake.webhook('payment.captured', { payment: captured });
      expect((await webhook(event.body, event.headers)).body.outcome).toBe('refunded');
      expect(fake.refunds.get(paymentId)).toMatchObject({ amount: 412_882 });
      const after = await subscriptionOf(t.tenantId);
      expect(after.current_period_end.getTime()).toBe(end.getTime());
      const docs = await ownerSql(
        `select kind from identity.billing_invoice where payment_id = $1 order by created_at`,
        [pending.rows[0].id],
      );
      expect(docs.rows.map((r) => r.kind)).toEqual(['invoice', 'credit_note']);
      expect((await t.admin.get('/v1/plan')).body.subscription.renewal_debit).toBe('refunded');
    });

    it('review GST: a foreign card (Razorpay `international`) is an export; the GST part is refunded', async () => {
      const t = await freeOrg('rzp-rv-foreign');
      const checkout = await startCheckout(t, 'starter');
      const paid = fake.pay(checkout.order_id, { international: true });
      const ok = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        ...paid,
      });
      expect(ok.status, ok.raw).toBe(200);
      const pay = await ownerSql(
        `select amount_taxable::int as taxable, amount_tax::int as tax, refunded_amount::int as refunded,
                payer_international from identity.billing_payment where id = $1`,
        [checkout.checkout_id],
      );
      expect(pay.rows[0]).toEqual({
        taxable: 412_882,
        tax: 0,
        refunded: 62_982,
        payer_international: true,
      });
      expect(fake.refunds.get(paid.razorpay_payment_id)).toMatchObject({ amount: 62_982 });
      const inv = await ownerSql(
        `select kind, supply_type from identity.billing_invoice where payment_id = $1 order by created_at`,
        [checkout.checkout_id],
      );
      expect(inv.rows).toEqual([
        { kind: 'invoice', supply_type: 'export' },
        { kind: 'credit_note', supply_type: 'export' },
      ]);
    });

    it('the key secret and the webhook secret never reach an answer or the database in clear', async () => {
      const { op } = await signedInOperator(app, 'razorpay-read');
      const list = await op.get('/v1/operator/payment-providers');
      expect(list.raw).not.toContain(fake.keySecret);
      expect(list.raw).not.toContain(fake.webhookSecret);
      const mine = list.body.data.find((p: { id: string }) => p.id === providerId);
      expect(mine.secrets).toEqual([
        { name: 'key_secret', set: true, last4: fake.keySecret.slice(-4) },
        { name: 'webhook_secret', set: true, last4: fake.webhookSecret.slice(-4) },
      ]);
      const stored = await ownerSql(
        `select encode(secret_ciphertext, 'escape') as c from identity.payment_provider where id = $1`,
        [providerId],
      );
      expect(stored.rows[0].c).not.toContain(fake.keySecret);
      const audit = await ownerSql(
        `select detail::text as d from identity.operator_audit where detail->>'provider_id' = $1`,
        [providerId],
      );
      for (const r of audit.rows) {
        expect(r.d).not.toContain(fake.keySecret);
        expect(r.d).not.toContain(fake.webhookSecret);
      }
      const events = await ownerSql(`select * from identity.payment_event where provider_id = $1`, [
        providerId,
      ]);
      expect(JSON.stringify(events.rows)).not.toContain(fake.webhookSecret);
    });
  },
);
