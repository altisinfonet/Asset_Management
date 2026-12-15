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
import { FakePayu, payuSettings } from '../support/fake-payu.js';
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
/** This suite's routing country (never another suite's: XP, XQ, XU, XV, XW, XZ, XL are the payments suite's, XR Razorpay's). */
const COUNTRY = 'XY';
const WEB = 'http://web.payu.test';

/**
 * PayU India through STANDING INSTRUCTIONS (ED-85 phase 2), against a FAKE PayU (recorded answer shapes of
 * docs.payu.in, its own hashes; key and salt generated per run) and the real database (direct and through
 * PgBouncer): the provider added in the operator console (the salt encrypted, never answered) and its connection
 * test; the checkout as a form for PayU's hosted page (the hash made on the server); the browser's return through the
 * API (reverse hash, then `verify_payment`: our txnid, our amount) and the page's confirmation; a tampered return
 * refused; the renewal as a pre-debit notification and, 48 hours later, a debit on the mandate found by polling; a
 * pending UPI payment completed by PayU's form webhook (and a forged one refused, a replay ignored); the sign-up's
 * paid creation through the return; no secret ever answered.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `PayU standing instructions (ED-85; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let fake: FakePayu;
    let engine: BillingEngine;
    let signups: SignupService;
    let providerId = '';
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      fake = await new FakePayu().start();
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ...payuSettings(fake),
        WEB_BASE_URL: WEB,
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
      const { op, creds } = await signedInOperator(app, 'payu');
      const added = await op.post('/v1/operator/payment-providers', {
        kind: 'payu',
        label: `PayU test ${uniq()}`,
        mode: 'test',
        key_id: fake.key,
        secrets: { salt: fake.salt },
        code: operatorCode(creds, 0),
      });
      if (added.status !== 201) throw new Error(`provider not added: ${added.raw}`);
      expect(added.raw).not.toContain(fake.salt);
      expect(added.body.secrets).toEqual([{ name: 'salt', set: true, last4: fake.salt.slice(-4) }]);
      providerId = added.body.id;
      const tested = await op.post(`/v1/operator/payment-providers/${providerId}/test`);
      if (!tested.body.last_test?.ok) throw new Error(`connection test failed: ${tested.raw}`);
      // the other payment suites add their rules at the same time: a taken position is tried again
      for (let attempt = 0; ; attempt++) {
        try {
          await ownerSql(
            `insert into identity.payment_route (id, position, provider_id, currency, country, updated_by)
             values (gen_random_uuid(), coalesce((select max(position) from identity.payment_route), 0) + 1, $1, null, $2, 'test')`,
            [providerId, COUNTRY],
          );
          break;
        } catch (err) {
          if (attempt >= 10 || !/payment_route_position_key/.test(String(err))) throw err;
          await new Promise((r) => setTimeout(r, 50 + attempt * 50));
        }
      }
      const enabled = await op.post(`/v1/operator/payment-providers/${providerId}/enable`);
      if (enabled.status !== 200) throw new Error(`not enabled: ${enabled.raw}`);
    });

    afterAll(async () => {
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
      expect(started.raw).not.toContain(fake.salt);
      return started.body.checkout;
    }

    /** The customer's browser posted back by PayU's hosted page (a cross-site form POST: no cookie, no token). */
    async function browserReturn(checkoutId: string, fields: Record<string, string>) {
      const url = `/v1/billing/checkout-return/${checkoutId}`;
      const res = await app.inject({
        method: 'POST',
        url,
        payload: new URLSearchParams(fields).toString(),
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'https://test.payu.in',
          'x-forwarded-for': '203.0.113.51',
        },
      });
      observe('POST', url, res.statusCode);
      return { status: res.statusCode, location: String(res.headers.location ?? '') };
    }

    async function webhook(body: string, contentType = 'application/x-www-form-urlencoded') {
      const url = `/v1/billing/webhooks/${providerId}`;
      const res = await app.inject({
        method: 'POST',
        url,
        payload: body,
        headers: { 'content-type': contentType, 'x-forwarded-for': '203.0.113.52' },
      });
      observe('POST', url, res.statusCode);
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
    }

    async function onPlan(t: TenantFixture, plan: 'starter' | 'pro', interval = 'monthly') {
      const checkout = await startCheckout(t, plan, interval);
      const back = fake.pay(checkout.form);
      const ret = await browserReturn(checkout.checkout_id, back);
      expect(ret.status).toBe(303);
      expect(ret.location).toBe(
        `${WEB}/settings/plan/?checkout=${checkout.checkout_id}&result=paid`,
      );
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect(confirmed.body.plan.key).toBe(plan);
      return { checkout, back };
    }

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select s.id::text as id, s.reference, s.status, s.current_period_start, s.current_period_end,
                m.provider_token_id as token, m.provider_customer_id as customer, m.method, m.label
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
           left join identity.payment_mandate m on m.id = s.mandate_id
          where s.tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];

    // ------------------------------------------------------------------------------------ the tests

    it('the console: a PayU account needs a merchant key and the salt; wrong ones fail the connection test', async () => {
      const { op, creds } = await signedInOperator(app, 'payu-bad');
      const kinds = await op.get('/v1/operator/payment-providers');
      expect(kinds.status).toBe(200);
      const bad = await op.post('/v1/operator/payment-providers', {
        kind: 'payu',
        label: 'Wrong salt',
        mode: 'test',
        key_id: fake.key,
        secrets: { salt: `${fake.salt.slice(0, -4)}zzzz` },
        code: operatorCode(creds, 0),
      });
      expect(bad.status, bad.raw).toBe(201);
      expect(bad.body).toMatchObject({ kind: 'payu', mode: 'test' });
      const tested = await op.post(`/v1/operator/payment-providers/${bad.body.id}/test`);
      expect(tested.body.last_test).toMatchObject({
        ok: false,
        error: 'PayU refused the merchant key or salt.',
      });
      const malformed = await op.post('/v1/operator/payment-providers', {
        kind: 'payu',
        label: 'Malformed',
        key_id: 'not a key!',
        secrets: { salt: fake.salt },
        code: operatorCode(creds, 1),
      });
      expect(malformed.status).toBe(422);
      expect((await op.del(`/v1/operator/payment-providers/${bad.body.id}`)).status).toBe(204);
    });

    it('a checkout answers a form for PayU (the hash made on the server, a standing instruction) and changes nothing yet', async () => {
      const t = await freeOrg('payu-checkout');
      const checkout = await startCheckout(t, 'starter');
      expect(checkout).toMatchObject({
        provider: 'payu',
        provider_id: providerId,
        key_id: fake.key,
        customer_id: null,
        recurring: true,
        amount: 412_882,
        currency: 'INR',
      });
      expect(checkout.order_id).toBe(checkout.form.fields.txnid);
      expect(checkout.form).toMatchObject({
        action: `${fake.baseUrl}/_payment`,
        method: 'POST',
        fields: {
          key: fake.key,
          amount: '4128.82',
          si: '1',
          api_version: '7',
          udf1: checkout.checkout_id,
          surl: `${WEB}/v1/billing/checkout-return/${checkout.checkout_id}`,
          furl: `${WEB}/v1/billing/checkout-return/${checkout.checkout_id}`,
        },
      });
      expect(checkout.form.fields.hash).toBe(fake.requestHash(checkout.form.fields));
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    });

    it('the return: a tampered answer changes nothing; a good one activates once, with the card saved', async () => {
      const t = await freeOrg('payu-return');
      const checkout = await startCheckout(t, 'starter');
      const back = fake.pay(checkout.form);
      const tampered = await browserReturn(checkout.checkout_id, { ...back, amount: '1.00' });
      expect(tampered.location).toBe(
        `${WEB}/settings/plan/?checkout=${checkout.checkout_id}&result=failed`,
      );
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
      // the page's confirmation without PayU's answer proves nothing
      const early = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect([early.status, early.body.code]).toEqual([400, 'payment-verification-failed']);
      const ok = await browserReturn(checkout.checkout_id, back);
      expect(ok.location).toBe(
        `${WEB}/settings/plan/?checkout=${checkout.checkout_id}&result=paid`,
      );
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect(confirmed.body.subscription).toMatchObject({
        provider: 'payu',
        status: 'active',
        payment_method: 'Card ending 2346',
      });
      const sub = await subscriptionOf(t.tenantId);
      expect(sub).toMatchObject({
        status: 'active',
        token: back.mihpayid,
        customer: 'card',
        method: 'card',
      });
      // the same return again (a reload): nothing twice
      expect((await browserReturn(checkout.checkout_id, back)).location).toContain('result=paid');
      const invoices = await ownerSql(
        `select count(*)::int as n from identity.billing_invoice where tenant_id = $1`,
        [t.tenantId],
      );
      expect(invoices.rows[0].n).toBe(1);
      // another organisation cannot confirm it
      const other = await freeOrg('payu-return-other');
      const stolen = await other.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect([stolen.status, stolen.body.code]).toEqual([400, 'payment-verification-failed']);
    });

    it('a renewal: asked 96 hours ahead (PayU makes us send the pre-debit notification), the debit 48 hours later, found by polling', async () => {
      const t = await freeOrg('payu-renew');
      const { back } = await onPlan(t, 'starter');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      // BILLING_DEBIT_LEAD_HOURS (48) plus PayU's own 48-hour notice
      const planned = (
        await ownerSql(`select next_charge_at from identity.plan_subscription where id = $1`, [
          sub.id,
        ])
      ).rows[0].next_charge_at as Date;
      expect(end.getTime() - planned.getTime()).toBe(96 * HOUR);
      await engine.runRenewals(new Date(end.getTime() - 97 * HOUR), { only: [sub.id] });
      expect(
        fake.requests.some(
          (r) => r.command === 'pre_debit_SI' && JSON.parse(r.var1).authpayuid === back.mihpayid,
        ),
      ).toBe(false);
      const asked = new Date(end.getTime() - 95 * HOUR);
      await engine.runRenewals(asked, { only: [sub.id] });
      const pre = fake.requests.filter(
        (r) => r.command === 'pre_debit_SI' && JSON.parse(r.var1).authpayuid === back.mihpayid,
      );
      expect(pre).toHaveLength(1);
      const notice = JSON.parse(pre[0]!.var1);
      expect(notice).toMatchObject({ amount: '4128.82' });
      const pay = (
        await ownerSql(
          `select id::text as id, provider_order_id, provider_payment_id from identity.billing_payment
          where subscription_id = $1 and status = 'pending'`,
          [sub.id],
        )
      ).rows[0];
      expect(pay.provider_order_id).toBe(notice.invoiceDisplayNumber);
      expect((await t.admin.get('/v1/plan')).body.subscription.renewal_in_progress).toBe(true);
      // polled before the 48 hours have passed (the adapter's clock is the real one): no debit yet
      await engine.runRenewals(new Date(asked.getTime() + 2 * HOUR), { only: [sub.id] });
      expect(fake.requests.some((r) => r.command === 'si_transaction')).toBe(false);
      // 48 hours later (the scheduled debit's time moved into the past)
      await ownerSql(
        `update identity.billing_payment set provider_payment_id = regexp_replace(provider_payment_id, '\\.[0-9]+\\.card$', '.1.card')
        where id = $1`,
        [pay.id],
      );
      await engine.runRenewals(new Date(asked.getTime() + 4 * HOUR), { only: [sub.id] });
      const debits = fake.requests.filter((r) => r.command === 'si_transaction');
      expect(debits).toHaveLength(1);
      expect(JSON.parse(debits[0]!.var1)).toMatchObject({
        authpayuid: back.mihpayid,
        txnid: pay.provider_order_id,
        invoiceDisplayNumber: pay.provider_order_id,
        amount: '4128.82',
      });
      const renewed = await subscriptionOf(t.tenantId);
      expect(renewed.current_period_start.getTime()).toBe(end.getTime());
      const paid = (
        await ownerSql(
          `select status, provider_payment_id from identity.billing_payment where id = $1`,
          [pay.id],
        )
      ).rows[0];
      expect(paid.status).toBe('paid');
      expect(paid.provider_payment_id).toMatch(/^\d+$/);
    });

    it('a renewal PayU refuses fails and is tried again later', async () => {
      const t = await freeOrg('payu-refused');
      await onPlan(t, 'starter');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      fake.preDebitRefusal = 'Mandate is not active';
      try {
        await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      } finally {
        fake.preDebitRefusal = null;
      }
      expect((await subscriptionOf(t.tenantId)).status).toBe('past_due');
      const failed = await ownerSql(
        `select status, failure_reason from identity.billing_payment where subscription_id = $1 and kind = 'renewal'`,
        [sub.id],
      );
      expect(failed.rows[0]).toMatchObject({
        status: 'failed',
        failure_reason: 'Mandate is not active',
      });
    });

    it("a pending UPI payment: the return says so; PayU's form webhook completes it once; a forged one is refused", async () => {
      const t = await freeOrg('payu-upi');
      const checkout = await startCheckout(t, 'starter');
      const back = fake.pay(checkout.form, { mode: 'UPI', status: 'pending' });
      const ret = await browserReturn(checkout.checkout_id, back);
      expect(ret.location).toBe(
        `${WEB}/settings/plan/?checkout=${checkout.checkout_id}&result=pending`,
      );
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
      fake.settle(checkout.order_id, 'success');
      const body = fake.callback(checkout.order_id);
      const forged = await webhook(body.replace(/amount=[0-9.]+/, 'amount=1.00'));
      expect([forged.status, forged.body.code]).toEqual([400, 'payment-verification-failed']);
      const res = await webhook(body);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true, outcome: 'paid' });
      expect((await webhook(body)).body.outcome).toBe('duplicate');
      const plan = await t.admin.get('/v1/plan');
      expect(plan.body.plan.key).toBe('starter');
      expect(plan.body.subscription.payment_method).toBe('UPI AutoPay');
      expect((await subscriptionOf(t.tenantId)).method).toBe('upi');
      // the page's confirmation after it: the plan as it is now
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect(confirmed.status).toBe(200);
    });

    it("card or UPI AutoPay: the customer's choice goes into PayU's form; PayU needs a mobile number for both", async () => {
      const t = await freeOrg('payu-method');
      // 0.7.2: PayU marks the mobile number mandatory: asked whatever the method
      expect((await t.admin.get('/v1/plan')).body).toMatchObject({
        payment_methods: ['card', 'upi'],
        phone_required: true,
      });
      const upiNoPhone = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        method: 'upi',
      });
      expect([upiNoPhone.status, upiNoPhone.body.errors?.[0]?.code]).toEqual([
        422,
        'phone-required',
      ]);
      const upi = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        method: 'upi',
        phone: '+919000090000',
      });
      expect(upi.status, upi.raw).toBe(200);
      expect(upi.body.checkout.form.fields.enforce_paymethod).toBe('upi');
      expect(upi.body.checkout.form.fields.hash).toBe(
        fake.requestHash(upi.body.checkout.form.fields),
      );
      const card = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        method: 'card',
        phone: '+919000090000',
      });
      expect(card.body.checkout.form.fields.enforce_paymethod).toBe('creditcard|debitcard');
      const noPhone = await (
        await freeOrg('payu-method-nophone')
      ).admin.post('/v1/plan/checkout', {
        plan: 'starter',
        method: 'card',
      });
      expect([noPhone.status, noPhone.body.errors?.[0]?.code]).toEqual([422, 'phone-required']);
    });

    it('a yearly Pro checkout (above INR 15,000) asks for no standing instruction', async () => {
      const t = await freeOrg('payu-yearly');
      const checkout = await startCheckout(t, 'pro', 'yearly');
      expect(checkout.recurring).toBe(false);
      expect(checkout.form.fields.si).toBeUndefined();
      expect(checkout.form.fields.hash).toBe(fake.requestHash(checkout.form.fields));
    });

    it('sign-up on a paid plan: the return lands on the sign-up, then the same call with checkout_id creates it', async () => {
      const email = `payu-signup-${uniq()}@signup.example`;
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
      const step = await new Client(app).post('/v1/signup/verify', { token });
      // 0.7.2: the step asks for the mobile number with the plan (PayU needs one)
      expect(step.body).toMatchObject({ phone_required: true, payment_methods: ['card', 'upi'] });
      await new Client(app).post('/v1/signup/password', {
        token,
        password: 'Sign-up test passphrase 2026',
      });
      const browser = new Client(app);
      const organisation = `Paid ${uniq()}`;
      const noPhone = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        organisation_name: organisation,
      });
      expect([noPhone.status, noPhone.body.errors?.[0]?.pointer]).toEqual([422, '/phone']);
      const first = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        organisation_name: organisation,
        phone: '+919000090021',
      });
      expect([first.status, first.body.status], first.raw).toEqual([202, 'payment_required']);
      expect(first.body.checkout).toMatchObject({ provider: 'payu', prefill: { email } });
      const checkoutId = first.body.checkout.checkout_id;
      const back = fake.pay(first.body.checkout.form);
      const ret = await browserReturn(checkoutId, back);
      expect(ret.location).toBe(`${WEB}/signup/payment-return/?checkout=${checkoutId}&result=paid`);
      const created = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        checkout_id: checkoutId,
        provider_response: {},
      });
      expect(created.status, created.raw).toBe(201);
      const row = await ownerSql(
        `select p.plan_key, p.provider, s.tenant_id::text = p.tenant_id::text as attached, s.customer_phone
         from identity.tenant_plan p join identity.plan_subscription s on s.reference = p.provider_ref
        where p.signup_email = $1`,
        [email],
      );
      // the number given at the sign-up stays with the organisation's subscription (its renewals and approvals)
      expect(row.rows[0]).toEqual({
        plan_key: 'starter',
        provider: 'payu',
        attached: true,
        customer_phone: '+919000090021',
      });
    });

    it('a return for an unknown checkout changes nothing', async () => {
      const res = await browserReturn('0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f', {
        status: 'success',
      });
      expect(res.status).toBe(303);
      expect(res.location).toContain('result=failed');
    });
  },
);
