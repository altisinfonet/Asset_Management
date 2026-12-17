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
import { cashfreeSettings, FakeCashfree } from '../support/fake-cashfree.js';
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
import {
  addRoute,
  operatorCode,
  retireProvider,
  ROUTING_COUNTRY,
  signedInOperator,
} from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** This suite's routing country (its rule never matches the other suites' checkouts). */
const COUNTRY = ROUTING_COUNTRY.cashfree;
const PHONE = '+919000090000';

/**
 * Cashfree through its SUBSCRIPTIONS API with an ON_DEMAND plan (ED-85, 0.7.1: Cashfree runs no schedule, we raise
 * every charge), against a FAKE Cashfree (recorded response shapes, never the real one) and the real database (direct
 * and through PgBouncer): the provider added in the operator console (app id and secret key, the mode chosen) and its
 * connection test; the checkout (a subscription whose authorisation takes the first payment, the hosted checkout's
 * session); the confirmation verified on the server by FETCHING the subscription and its authorisation payment (our
 * amount, SUCCESS); the renewal as a CHARGE two days ahead, completed by the signed webhook or by polling; a failed
 * charge; a yearly renewal approved by the customer (never auto-debited above INR 15,000); the webhook's signature,
 * freshness and per-provider replay safety; cancel (the mandate cancelled at Cashfree); the sign-up's paid creation;
 * Cashfree unreachable; no secret ever answered.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `Cashfree subscriptions, ON_DEMAND (ED-85; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let fake: FakeCashfree;
    let engine: BillingEngine;
    let signups: SignupService;
    let providerId = '';
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      fake = await new FakeCashfree().start();
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ...cashfreeSettings(fake),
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
      // the operator adds Cashfree in the console, tests it, routes this suite's country to it, enables it
      const { op, creds } = await signedInOperator(app, 'cashfree');
      const added = await op.post('/v1/operator/payment-providers', {
        kind: 'cashfree',
        label: `Cashfree test ${uniq()}`,
        mode: 'test',
        key_id: fake.appId,
        secrets: { secret_key: fake.secretKey },
        code: operatorCode(creds, 0),
      });
      if (added.status !== 201) throw new Error(`provider not added: ${added.raw}`);
      providerId = added.body.id;
      const tested = await op.post(`/v1/operator/payment-providers/${providerId}/test`);
      if (!tested.body.last_test?.ok) throw new Error(`connection test failed: ${tested.raw}`);
      await addRoute(providerId, { country: COUNTRY });
      const enabled = await op.post(`/v1/operator/payment-providers/${providerId}/enable`);
      if (enabled.status !== 200) throw new Error(`not enabled: ${enabled.raw}`);
    });

    afterAll(async () => {
      // the provider leaves with the suite (the next run, and the other suites' routing, never see it)
      if (providerId) {
        // disabled first, then its rule (support.ts)
        await retireProvider(providerId, { remove: true });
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
      const started = await t.admin.post('/v1/plan/checkout', { plan, interval, phone: PHONE });
      expect(started.status, started.raw).toBe(200);
      return started.body.checkout;
    }

    const confirm = (t: TenantFixture, checkout: { checkout_id: string; order_id: string }) =>
      t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        provider_response: { subscription_id: checkout.order_id },
      });

    async function onPlan(t: TenantFixture, plan: 'starter' | 'pro', interval = 'monthly') {
      const checkout = await startCheckout(t, plan, interval);
      fake.authorize(checkout.order_id);
      const confirmed = await confirm(t, checkout);
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect(confirmed.body.plan.key).toBe(plan);
      return { checkout, plan: confirmed.body };
    }

    async function webhook(body: string, headers: Record<string, string>) {
      const url = `/v1/billing/webhooks/${providerId}`;
      const res = await app.inject({
        method: 'POST',
        url,
        payload: body,
        headers: { ...headers, 'x-forwarded-for': '203.0.113.51' },
      });
      observe('POST', url, res.statusCode);
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
    }

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select s.id::text as id, s.reference, s.status, s.current_period_start, s.current_period_end, s.next_charge_at,
                s.renewal_attempts, m.provider_token_id as token, m.provider_customer_id as customer, m.method,
                m.label, m.status as mandate_status, m.max_amount::int as max_amount
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
           left join identity.payment_mandate m on m.id = s.mandate_id
          where s.tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];

    const pendingCharge = async (subId: string) =>
      (
        await ownerSql(
          `select provider_order_id, provider_payment_id from identity.billing_payment
            where subscription_id = $1 and kind = 'renewal' and status = 'pending'`,
          [subId],
        )
      ).rows[0] as { provider_order_id: string; provider_payment_id: string | null } | undefined;

    // ------------------------------------------------------------------------------------ the tests

    it('the console: Cashfree is built, its mode is chosen (a TEST app id is test), wrong keys fail the test', async () => {
      const { op, creds } = await signedInOperator(app, 'cashfree-bad');
      const list = await op.get('/v1/operator/payment-providers');
      expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'cashfree')).toEqual({
        kind: 'cashfree',
        available: true,
        key_id_label: 'App id',
        secrets: ['secret_key'],
        // 0.8.2: Cashfree takes recurring payments in INR only
        currencies: ['INR'],
      });
      const usd = await op.post('/v1/operator/payment-providers', {
        kind: 'cashfree',
        label: 'Dollars',
        mode: 'test',
        key_id: fake.appId,
        secrets: { secret_key: 'not-the-secret-key-x' },
        settings: { currencies: ['INR', 'USD'] },
        code: operatorCode(creds, 0),
      });
      expect([usd.status, usd.body.errors?.[0]]).toMatchObject([
        422,
        { pointer: '/settings/currencies/1', code: 'currency-unsupported' },
      ]);
      const bad = await op.post('/v1/operator/payment-providers', {
        kind: 'cashfree',
        label: 'Wrong keys',
        mode: 'live',
        key_id: fake.appId,
        secrets: { secret_key: 'not-the-secret-key-x' },
        code: operatorCode(creds, 0),
      });
      expect(bad.status, bad.raw).toBe(201);
      // the TEST app id says test, whatever was chosen
      expect(bad.body.mode).toBe('test');
      expect(bad.body.webhook_url).toMatch(new RegExp(`/v1/billing/webhooks/${bad.body.id}$`));
      const tested = await op.post(`/v1/operator/payment-providers/${bad.body.id}/test`);
      expect(tested.body.last_test).toMatchObject({
        ok: false,
        error: 'Cashfree refused the app id or secret key (sandbox).',
      });
      expect((await op.post(`/v1/operator/payment-providers/${bad.body.id}/enable`)).status).toBe(
        409,
      );
      const malformed = await op.post('/v1/operator/payment-providers', {
        kind: 'cashfree',
        label: 'Malformed',
        key_id: 'not an app id',
        secrets: { secret_key: fake.secretKey },
        code: operatorCode(creds, 1),
      });
      expect(malformed.status).toBe(422);
      expect((await op.del(`/v1/operator/payment-providers/${bad.body.id}`)).status).toBe(204);
    });

    it('a checkout is a Cashfree subscription with an ON_DEMAND plan whose authorisation is the first payment', async () => {
      const t = await freeOrg('cf-checkout');
      const checkout = await startCheckout(t, 'starter');
      expect(checkout).toMatchObject({
        provider: 'cashfree',
        provider_id: providerId,
        key_id: fake.appId,
        recurring: true,
        environment: 'sandbox',
        amount: 412_882,
        currency: 'INR',
        plan: 'starter',
        interval: 'monthly',
      });
      expect(checkout.order_id).toBe(`at_${checkout.checkout_id.replace(/-/g, '')}`);
      expect(checkout.session_id).toMatch(/^subs_session_/);
      const sub = fake.subscriptions.get(checkout.order_id)!;
      expect(sub.plan_details).toMatchObject({ plan_type: 'ON_DEMAND', plan_max_amount: 4128.82 });
      expect(sub.authorization_details).toMatchObject({
        authorization_amount: 4128.82,
        authorization_amount_refund: false,
      });
      expect(sub.customer_details).toMatchObject({ customer_phone: '9000090000' });
      const created = fake.requests.find(
        (r) => r.path === '/pg/subscriptions' && r.body?.subscription_id === checkout.order_id,
      )!;
      expect(
        (created.body!.authorization_details as { payment_methods: string[] }).payment_methods,
      ).toEqual(['card', 'upi']);
      expect(created.headers['x-api-version']).toBe('2025-01-01');
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    });

    it('a checkout without a mobile number is refused before Cashfree is asked (422 on /phone)', async () => {
      const t = await freeOrg('cf-nophone');
      const before = fake.requests.length;
      const res = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
      expect([res.status, res.body.code]).toEqual([422, 'validation']);
      expect(res.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual(['/phone']);
      expect(fake.requests.length).toBe(before);
    });

    it('confirm: verified by fetching from Cashfree; unpaid, another amount or another organisation refused', async () => {
      const t = await freeOrg('cf-confirm');
      const checkout = await startCheckout(t, 'starter');
      // not authorised yet: refused, nothing changes, and it can be confirmed later
      const early = await confirm(t, checkout);
      expect([early.status, early.body.code]).toEqual([400, 'payment-verification-failed']);
      // the page naming another subscription is refused
      const named = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
        provider_response: { subscription_id: 'at_somebody_else' },
      });
      expect([named.status, named.body.code]).toEqual([400, 'payment-verification-failed']);
      fake.authorize(checkout.order_id);
      const other = await freeOrg('cf-confirm-other');
      const stolen = await confirm(other, checkout);
      expect([stolen.status, stolen.body.code]).toEqual([400, 'payment-verification-failed']);
      const ok = await confirm(t, checkout);
      expect(ok.status, ok.raw).toBe(200);
      expect(ok.body.plan.key).toBe('starter');
      expect(ok.body.subscription).toMatchObject({
        provider: 'cashfree',
        status: 'active',
        payment_method: 'Visa ending 1111',
      });
      const sub = await subscriptionOf(t.tenantId);
      expect(sub).toMatchObject({
        status: 'active',
        token: checkout.order_id,
        method: 'card',
        mandate_status: 'active',
        max_amount: 412_882,
      });
      expect((await confirm(t, checkout)).status).toBe(200);
      const invoices = await ownerSql(
        `select count(*)::int as n from identity.billing_invoice where tenant_id = $1`,
        [t.tenantId],
      );
      expect(invoices.rows[0].n).toBe(1);
    });

    it('an authorisation for another amount than ours is refused', async () => {
      const t = await freeOrg('cf-amount');
      const checkout = await startCheckout(t, 'starter');
      fake.authorize(checkout.order_id, { amount: 1 });
      const res = await confirm(t, checkout);
      expect([res.status, res.body.code]).toEqual([400, 'payment-verification-failed']);
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    });

    it('the signed webhook completes a first payment when the page was closed', async () => {
      const t = await freeOrg('cf-closed');
      const checkout = await startCheckout(t, 'starter');
      const auth = fake.authorize(checkout.order_id, { group: 'upi' });
      const event = fake.webhook('SUBSCRIPTION_AUTH_STATUS', {
        ...auth,
        subscription_details: { subscription_id: checkout.order_id, subscription_status: 'ACTIVE' },
      });
      const res = await webhook(event.body, event.headers);
      expect(res.body).toEqual({ received: true, outcome: 'paid' });
      expect(await subscriptionOf(t.tenantId)).toMatchObject({
        status: 'active',
        method: 'upi',
        label: 'UPI AutoPay',
      });
    });

    it('a renewal is a CHARGE two days ahead on the mandate; the signed webhook completes it once', async () => {
      const t = await freeOrg('cf-renew');
      await onPlan(t, 'starter');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      const charges = fake.requests.filter(
        (r) => r.path === '/pg/subscriptions/pay' && r.body?.subscription_id === sub.token,
      );
      expect(charges).toHaveLength(1);
      expect(charges[0]!.body).toMatchObject({ payment_type: 'CHARGE', payment_amount: 4128.82 });
      expect(charges[0]!.body!.payment_schedule_date).toMatch(
        /^\d{4}-\d{2}-\d{2}T00:00:00\+05:30$/,
      );
      expect(charges[0]!.headers['x-idempotency-key']).toBe(charges[0]!.body!.payment_id);
      const pay = (await pendingCharge(sub.id))!;
      expect(pay.provider_order_id).toBe(`${sub.token}:${charges[0]!.body!.payment_id}`);
      expect((await t.admin.get('/v1/plan')).body.subscription.renewal_in_progress).toBe(true);
      // Cashfree debits after the pre-debit notification and posts SUBSCRIPTION_PAYMENT_SUCCESS
      const settled = fake.settle(sub.token, charges[0]!.body!.payment_id as string, 'SUCCESS');
      const event = fake.webhook('SUBSCRIPTION_PAYMENT_SUCCESS', settled);
      // a forged signature, and a correctly signed but stale delivery, are refused
      expect(
        (
          await webhook(event.body, {
            ...event.headers,
            'x-webhook-signature': 'A'.repeat(43) + '=',
          })
        ).status,
      ).toBe(400);
      const stale = fake.webhook('SUBSCRIPTION_PAYMENT_SUCCESS', settled, Date.now() - 10 * 60_000);
      const staleRes = await webhook(stale.body, stale.headers);
      expect([staleRes.status, staleRes.body.code]).toEqual([400, 'payment-verification-failed']);
      const res = await webhook(event.body, event.headers);
      expect(res.body).toEqual({ received: true, outcome: 'paid' });
      expect((await webhook(event.body, event.headers)).body.outcome).toBe('duplicate');
      const renewed = await subscriptionOf(t.tenantId);
      expect(renewed.current_period_start.getTime()).toBe(end.getTime());
      // a second scheduler run asks nothing more
      await engine.runRenewals(new Date(end.getTime() - 46 * HOUR), { only: [sub.id] });
      expect(
        fake.requests.filter(
          (r) => r.path === '/pg/subscriptions/pay' && r.body?.subscription_id === sub.token,
        ),
      ).toHaveLength(1);
    });

    it('a charge settled without a webhook is found by polling; a failed one is tried again', async () => {
      const t = await freeOrg('cf-poll');
      await onPlan(t, 'pro');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      const pay = (await pendingCharge(sub.id))!;
      const [subscriptionId, paymentId] = pay.provider_order_id.split(':') as [string, string];
      fake.settle(subscriptionId, paymentId, 'FAILED');
      // an hour later the scheduler asks Cashfree: failed, past due, the next attempt later
      const r = await engine.runRenewals(new Date(end.getTime() - 45 * HOUR), { only: [sub.id] });
      expect(r.polled).toBe(1);
      const s = await subscriptionOf(t.tenantId);
      expect(s).toMatchObject({ status: 'past_due', renewal_attempts: 1 });
      // Cashfree refuses the next attempt outright (4xx): failed again, at once
      fake.failCharge = { status: 400, message: 'subscription is on hold' };
      await engine.runRenewals(new Date(s.next_charge_at.getTime() + 60_000), { only: [sub.id] });
      fake.failCharge = null;
      expect((await subscriptionOf(t.tenantId)).renewal_attempts).toBe(2);
      const failed = await ownerSql(
        `select failure_reason from identity.billing_payment where subscription_id = $1 and status = 'failed' order by created_at`,
        [sub.id],
      );
      expect(failed.rows.map((x) => x.failure_reason)).toEqual([
        'Insufficient funds in account',
        'subscription is on hold',
      ]);
    });

    it('a yearly renewal above INR 15,000 is never auto-debited: the customer approves it in a new checkout', async () => {
      const t = await freeOrg('cf-yearly');
      await onPlan(t, 'starter', 'yearly');
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 7 * DAY + HOUR), { only: [sub.id] });
      expect(
        fake.requests.some(
          (r) => r.path === '/pg/subscriptions/pay' && r.body?.subscription_id === sub.token,
        ),
      ).toBe(false);
      expect((await subscriptionOf(t.tenantId)).status).toBe('pending_approval');
      const approve = await t.admin.post('/v1/plan/subscription/approve-renewal');
      expect(approve.status, approve.raw).toBe(200);
      const checkout = approve.body.checkout;
      expect(checkout).toMatchObject({ provider: 'cashfree', amount: 4_128_820, recurring: true });
      expect(checkout.order_id).not.toBe(sub.token);
      fake.authorize(checkout.order_id);
      const confirmed = await confirm(t, checkout);
      expect(confirmed.status, confirmed.raw).toBe(200);
      const after = await subscriptionOf(t.tenantId);
      expect(after.status).toBe('active');
      expect(after.current_period_start.getTime()).toBe(end.getTime());
      // the new approval renewed the mandate: the old Cashfree subscription is cancelled there
      expect(after.token).toBe(checkout.order_id);
      expect(fake.subscriptions.get(sub.token)!.subscription_status).toBe('CANCELLED');
    });

    it('a mandate the customer cancelled in the UPI app is marked cancelled by the signed webhook', async () => {
      const t = await freeOrg('cf-mandate');
      const { checkout } = await onPlan(t, 'starter');
      const event = fake.webhook('SUBSCRIPTION_STATUS_CHANGED', {
        subscription_details: {
          subscription_id: checkout.order_id,
          subscription_status: 'CUSTOMER_CANCELLED',
        },
      });
      expect((await webhook(event.body, event.headers)).body.outcome).toBe('mandate_cancelled');
      expect((await subscriptionOf(t.tenantId)).mandate_status).toBe('cancelled');
    });

    it('Cashfree unreachable: 502 and the checkout leaves nothing behind', async () => {
      const t = await freeOrg('cf-down');
      fake.failNext = { status: 503, count: 1 };
      const res = await t.admin.post('/v1/plan/checkout', { plan: 'starter', phone: PHONE });
      fake.failNext = null;
      expect([res.status, res.body.code]).toEqual([502, 'payment-provider-error']);
      const subs = await ownerSql(
        `select status from identity.plan_subscription where tenant_id = $1`,
        [t.tenantId],
      );
      expect(subs.rows.map((r) => r.status)).toEqual(['abandoned']);
    });

    it('sign-up on a paid plan: 202 with the Cashfree checkout, then created once Cashfree reports it paid', async () => {
      const email = `cf-signup-${uniq()}@signup.example`;
      const res = await new Client(app).post('/v1/signup', {
        display_name: 'Ana Silva',
        email,
        password: 'Sign-up test passphrase 2026',
        form_token: await signups.formToken(Date.now() - 10_000),
        website: '',
        accept_terms: true,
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
      const organisation = `Paid ${uniq()}`;
      const first = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        organisation_name: organisation,
        phone: PHONE,
      });
      expect([first.status, first.body.status], first.raw).toEqual([202, 'payment_required']);
      expect(first.body.checkout).toMatchObject({ provider: 'cashfree', prefill: { email } });
      fake.authorize(first.body.checkout.order_id);
      const created = await browser.post('/v1/signup/checkout', {
        token,
        plan: 'starter',
        organisation_name: organisation,
        checkout_id: first.body.checkout.checkout_id,
        provider_response: { subscription_id: first.body.checkout.order_id },
      });
      expect(created.status, created.raw).toBe(201);
      const row = await ownerSql(
        `select p.plan_key, p.provider from identity.tenant_plan p
          join identity.plan_subscription s on s.reference = p.provider_ref
         where p.signup_email = $1`,
        [email],
      );
      expect(row.rows[0]).toEqual({ plan_key: 'starter', provider: 'cashfree' });
    });

    it('the secret key never reaches an answer, the audit log or the database in clear', async () => {
      const { op } = await signedInOperator(app, 'cashfree-read');
      const list = await op.get('/v1/operator/payment-providers');
      expect(list.raw).not.toContain(fake.secretKey);
      const mine = list.body.data.find((p: { id: string }) => p.id === providerId);
      expect(mine).toMatchObject({ kind: 'cashfree', mode: 'test', key_id: fake.appId });
      expect(mine.secrets).toEqual([
        { name: 'secret_key', set: true, last4: fake.secretKey.slice(-4) },
      ]);
      const stored = await ownerSql(
        `select encode(secret_ciphertext, 'escape') as c from identity.payment_provider where id = $1`,
        [providerId],
      );
      expect(stored.rows[0].c).not.toContain(fake.secretKey);
      const audit = await ownerSql(
        `select detail::text as d from identity.operator_audit where detail->>'provider_id' = $1`,
        [providerId],
      );
      for (const r of audit.rows) expect(r.d).not.toContain(fake.secretKey);
    });
  },
);
