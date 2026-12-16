import 'reflect-metadata';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BillingEngine, PADDLE_CURRENCIES } from '../../src/billing/index.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { FakePaddle, paddleSettings } from '../support/fake-paddle.js';
import {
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
/** This suite's paying country (its rule never matches the other suites' checkouts) and its test currency. */
const COUNTRY = ROUTING_COUNTRY.paddle;
const CUR = 'XBA';
/** Documentation addresses (RFC 5737) the fixture database places in India and in the United States. */
const IP_INDIA = '198.51.100.7';
const IP_US = '203.0.113.9';

/**
 * Paddle Billing as the MERCHANT OF RECORD outside India (ED-89), against a FAKE Paddle (the shapes of Paddle's API
 * reference, never the real one) and the real database (direct and through PgBouncer): the provider added in the
 * operator console (client-side token, API key, notification secret) and its connection test, which prepares the two
 * products; the checkout as a Paddle transaction at our price (a non-catalog price) opened by Paddle.js; the payment
 * recorded from `transaction.completed` (the state fetched), no GST invoice of ours, Paddle's invoice in the list and
 * its PDF; the renewal recorded from Paddle's own transaction (our scheduler never charges); a failed renewal: the
 * grace, Paddle's cancellation, then Free; cancel and change of plan through Paddle; the operator's refund as an
 * adjustment; the webhook's signature, freshness and replay; a customer in India refused before or after the payment.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `Paddle, the Merchant of Record (ED-89; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let fake: FakePaddle;
    let engine: BillingEngine;
    let providerId = '';
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      fake = await new FakePaddle().start();
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ...paddleSettings(fake),
        BILLING_DEFAULT_COUNTRY: COUNTRY,
        BILLING_SUPPLIER_STATE_CODE: '19',
        ENTITLEMENTS_CACHE_SECONDS: '0',
        IP_COUNTRY_DB: join(dirname(fileURLToPath(import.meta.url)), 'ip-country.fixture.csv'),
      }));
      tenancy = newTenancy();
      engine = app.get(BillingEngine);
      const transport = app.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        sent.push(mail);
        return { messageId: `m-${sent.length}` };
      });
      // the operator prices the suite's currency, adds Paddle, tests it (the products), routes the country, enables it
      const { op, creds } = await signedInOperator(app, 'paddle');
      const priced = await op.put(`/v1/operator/prices/${CUR}`, {
        prices: {
          starter: { monthly: 10_000, yearly: 100_000 },
          pro: { monthly: 30_000, yearly: 300_000 },
        },
        code: operatorCode(creds, 0),
      });
      if (priced.status !== 200) throw new Error(`not priced: ${priced.raw}`);
      await ownerSql(
        `insert into identity.billing_currency_rule (country, currency, updated_by) values ($1, $2, 'test')
         on conflict (country) do update set currency = excluded.currency`,
        [COUNTRY, CUR],
      );
      const added = await op.post('/v1/operator/payment-providers', {
        kind: 'paddle',
        label: `Paddle test ${uniq()}`,
        key_id: fake.clientToken,
        secrets: { api_key: fake.apiKey, webhook_secret: fake.webhookSecret },
        settings: { currencies: [CUR] },
        code: operatorCode(creds, 1),
      });
      if (added.status !== 201) throw new Error(`provider not added: ${added.raw}`);
      providerId = added.body.id;
      const tested = await op.post(`/v1/operator/payment-providers/${providerId}/test`);
      if (!tested.body.last_test?.ok) throw new Error(`connection test failed: ${tested.raw}`);
      await addRoute(providerId, { country: COUNTRY, currency: CUR });
      const enabled = await op.post(`/v1/operator/payment-providers/${providerId}/enable`);
      if (enabled.status !== 200) throw new Error(`not enabled: ${enabled.raw}`);
    });

    afterAll(async () => {
      if (providerId) await retireProvider(providerId, { remove: true });
      await ownerSql(`delete from identity.plan_price where currency = $1`, [CUR]);
      await ownerSql(`delete from identity.billing_currency_rule where country = $1`, [COUNTRY]);
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      await fake?.stop();
      expect(contractViolations()).toEqual([]);
    });

    // ------------------------------------------------------------------------------------- helpers

    const freeOrg = async (label: string): Promise<TenantFixture> => {
      const t = await createTenant(app, tenancy, label, { plan: 'free' });
      const res = await t.admin.put('/v1/plan/billing-details', {
        legal_name: 'Paddle Test Inc.',
        address_line1: '1 Market Street',
        city: 'Somewhere',
        country: COUNTRY,
        email: `accounts-${uniq()}@example.org`,
      });
      if (res.status !== 200) throw new Error(`billing details: ${res.raw}`);
      return t;
    };

    const startCheckout = async (
      t: TenantFixture,
      plan: 'starter' | 'pro' = 'starter',
      ip = IP_US,
    ) => {
      const res = await t.admin.post(
        '/v1/plan/checkout',
        { plan, interval: 'monthly' },
        { headers: { 'x-forwarded-for': ip } },
      );
      expect(res.status, res.raw).toBe(200);
      return res.body.checkout as {
        checkout_id: string;
        order_id: string;
        key_id: string;
        provider: string;
        environment: string;
        amount: number;
      };
    };

    async function webhook(signed: { body: string; headers: Record<string, string> }) {
      const url = `/v1/billing/webhooks/${providerId}`;
      const res = await app.inject({
        method: 'POST',
        url,
        payload: signed.body,
        headers: { ...signed.headers, 'x-forwarded-for': '203.0.113.61' },
      });
      observe('POST', url, res.statusCode);
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
    }

    /** The customer pays in Paddle's overlay; Paddle posts `transaction.completed`. */
    async function paid(t: TenantFixture, opts: Parameters<FakePaddle['complete']>[1] = {}) {
      const checkout = await startCheckout(t);
      const done = fake.complete(checkout.order_id, opts);
      const res = await webhook(fake.webhook('transaction.completed', done.transaction));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return { checkout, ...done, outcome: res.body.outcome as string };
    }

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select s.id::text as id, s.reference, s.status, s.plan_key, s.billing_interval, s.price::int as price,
                s.billed_externally, s.current_period_start, s.current_period_end, s.next_charge_at,
                s.cancel_at_period_end, s.grace_ends_at, m.provider_token_id as token
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
           left join identity.payment_mandate m on m.id = s.mandate_id
          where s.tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];

    const paymentsOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select id::text as id, kind, status, amount_total::int as total, provider_amount_total::int as charged,
                provider_order_id, provider_invoice_number, payer_country, refunded_amount::int as refunded,
                period_start, period_end, location, location_basis, failure_reason
           from identity.billing_payment where tenant_id = $1 order by created_at`,
          [tenantId],
        )
      ).rows;

    const invoiceRows = async (tenantId: string) =>
      (await ownerSql(`select id from identity.billing_invoice where tenant_id = $1`, [tenantId]))
        .rows;

    // ------------------------------------------------------------------------------------ the tests

    it('the console: Paddle is built (client-side token, API key, notification secret), its products prepared once', async () => {
      const { op, creds } = await signedInOperator(app, 'paddle-console');
      const list = await op.get('/v1/operator/payment-providers');
      expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'paddle')).toEqual({
        kind: 'paddle',
        available: true,
        key_id_label: 'Client-side token',
        secrets: ['api_key', 'webhook_secret'],
        currencies: [...PADDLE_CURRENCIES],
      });
      const mine = list.body.data.find((p: { id: string }) => p.id === providerId);
      expect(mine).toMatchObject({
        kind: 'paddle',
        mode: 'test',
        settings: { currencies: [CUR], tax_category: 'saas' },
        webhook_url: expect.stringMatching(new RegExp(`/v1/billing/webhooks/${providerId}$`)),
      });
      expect(mine.settings.product_ids).toEqual({
        starter: expect.stringMatching(/^pro_[a-z0-9]{26}$/),
        pro: expect.stringMatching(/^pro_[a-z0-9]{26}$/),
      });
      expect(fake.products.get(mine.settings.product_ids.starter)).toMatchObject({
        tax_category: 'saas',
        custom_data: { asset_tracker_plan: 'starter' },
      });
      // a second test finds them again (no new products)
      const products = fake.products.size;
      expect(
        (await op.post(`/v1/operator/payment-providers/${providerId}/test`)).body.last_test.ok,
      ).toBe(true);
      expect(fake.products.size).toBe(products);
      // INR is never Paddle's (a customer in India pays our GST invoice)
      const inr = await op.post('/v1/operator/payment-providers', {
        kind: 'paddle',
        label: 'Rupees',
        key_id: fake.clientToken,
        secrets: { api_key: fake.apiKey, webhook_secret: fake.webhookSecret },
        settings: { currencies: ['INR'] },
        code: operatorCode(creds, 0),
      });
      expect([inr.status, inr.body.errors?.[0]?.code]).toEqual([422, 'currency-unsupported']);
      // a live token says live; a wrong API key fails the test (and it cannot be enabled)
      const bad = await op.post('/v1/operator/payment-providers', {
        kind: 'paddle',
        label: 'Wrong key',
        key_id: `live_${'a'.repeat(20)}`,
        secrets: { api_key: 'pdl_live_apikey_not-the-key', webhook_secret: fake.webhookSecret },
        code: operatorCode(creds, 1),
      });
      expect(bad.status, bad.raw).toBe(201);
      expect(bad.body.mode).toBe('live');
      // not set: USD, EUR and GBP
      expect(bad.body.settings.currencies).toEqual(['USD', 'EUR', 'GBP']);
      // the live host is Paddle's own: this server points every Paddle provider at the fake, which refuses the key
      const tested = await op.post(`/v1/operator/payment-providers/${bad.body.id}/test`);
      expect(tested.body.last_test).toMatchObject({ ok: false });
      expect(tested.body.last_test.error).toContain('Paddle refused the API key (production)');
      expect((await op.post(`/v1/operator/payment-providers/${bad.body.id}/enable`)).status).toBe(
        409,
      );
      expect((await op.del(`/v1/operator/payment-providers/${bad.body.id}`)).status).toBe(204);
      // never a secret in the answers
      expect(JSON.stringify(list.body)).not.toContain(fake.apiKey);
      expect(JSON.stringify(list.body)).not.toContain(fake.webhookSecret);
    });

    it("checkout: Paddle offered first; a Paddle transaction at our price for Paddle.js; paid by the webhook: active, no invoice of ours, Paddle's invoice listed", async () => {
      const t = await freeOrg('pd-checkout');
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.currency).toBe(CUR);
      expect(plan.payment_providers[0]).toMatchObject({
        id: providerId,
        kind: 'paddle',
        label: 'Paddle',
        methods: [],
        phone_required: false,
      });
      const checkout = await startCheckout(t);
      expect(checkout).toMatchObject({
        provider: 'paddle',
        key_id: fake.clientToken,
        environment: 'sandbox',
        amount: 10_000,
        currency: CUR,
      });
      expect(checkout.order_id).toMatch(/^txn_[a-z0-9]{26}$/);
      const created = fake.requests.find(
        (r) =>
          r.method === 'POST' &&
          r.path === '/transactions' &&
          (r.body?.custom_data as { at_payment?: string } | undefined)?.at_payment ===
            checkout.checkout_id,
      )!;
      const products = (
        await ownerSql(`select settings from identity.payment_provider where id = $1`, [providerId])
      ).rows[0].settings.product_ids;
      expect(created.body).toMatchObject({
        currency_code: CUR,
        collection_mode: 'automatic',
        items: [
          {
            quantity: 1,
            price: {
              billing_cycle: { interval: 'month', frequency: 1 },
              tax_mode: 'external',
              unit_price: { amount: '10000', currency_code: CUR },
              product_id: products.starter,
            },
          },
        ],
        custom_data: {
          at_payment: checkout.checkout_id,
          at_subscription: expect.stringMatching(/^sub_[0-9a-f]{32}$/),
        },
      });
      expect(created.headers['paddle-version']).toBe('1');
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');

      // the customer paid in the overlay (20 % local tax on top); Paddle posts transaction.completed
      const done = fake.complete(checkout.order_id, { country: 'US', taxRate: 0.2 });
      const res = await webhook(fake.webhook('transaction.completed', done.transaction));
      expect([res.status, res.body.outcome]).toEqual([200, 'paid']);
      const after = (await t.admin.get('/v1/plan')).body;
      expect(after.plan.key).toBe('starter');
      expect(after.subscription).toMatchObject({
        provider: 'paddle',
        merchant_of_record: 'paddle',
        status: 'active',
        approval_required: false,
        next_charge_on: null,
        payment_methods: [],
        payment_providers: [],
        update_payment_url: null,
        payment_method: 'Visa ending 4242',
      });
      const sub = await subscriptionOf(t.tenantId);
      expect(sub).toMatchObject({
        billed_externally: true,
        next_charge_at: null,
        token: done.subscription!.id,
      });
      expect(sub.current_period_end.toISOString()).toBe(
        (done.subscription!.current_billing_period as { ends_at: string }).ends_at,
      );
      const [pay] = await paymentsOf(t.tenantId);
      expect(pay).toMatchObject({
        kind: 'first',
        status: 'paid',
        total: 10_000,
        charged: 12_000,
        payer_country: 'US',
        provider_invoice_number: done.transaction.invoice_number,
        location: 'abroad',
        location_basis: 'billing_and_ip',
      });
      // no GST invoice of ours: Paddle invoices; its invoice is in the list, its PDF through our API
      expect(await invoiceRows(t.tenantId)).toEqual([]);
      const invoices = (await t.admin.get('/v1/plan/invoices')).body.data;
      expect(invoices).toEqual([
        expect.objectContaining({
          id: pay.id,
          issuer: 'paddle',
          kind: 'invoice',
          number: done.transaction.invoice_number,
          amount: 12_000,
          amount_taxable: 10_000,
          currency: CUR,
          cgst: 0,
          igst: 0,
          supply_type: 'export',
          place_of_supply: 'US',
          url: `/v1/plan/invoices/${pay.id}/pdf`,
        }),
      ]);
      const pdf = await t.admin.get(`/v1/plan/invoices/${pay.id}/pdf`);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.raw.startsWith('%PDF')).toBe(true);
      // the same event again: recorded once
      const again = await webhook(fake.webhook('transaction.completed', done.transaction));
      expect(again.body.outcome).toBe('unchanged');
      // another organisation cannot read it
      const other = await freeOrg('pd-other');
      expect((await other.admin.get(`/v1/plan/invoices/${pay.id}/pdf`)).status).toBe(404);
    });

    it('the page confirms after Paddle.js checkout.completed: the transaction is fetched (paid before Paddle linked the subscription)', async () => {
      const t = await freeOrg('pd-confirm');
      const checkout = await startCheckout(t);
      // not paid yet: refused, nothing changes
      const early = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect([early.status, early.body.code]).toEqual([400, 'payment-verification-failed']);
      const done = fake.complete(checkout.order_id, { status: 'paid', noSubscription: true });
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect(confirmed.body.plan.key).toBe('starter');
      expect((await subscriptionOf(t.tenantId)).token).toBeNull();
      // Paddle creates the subscription and says so: it becomes ours (found by our reference in custom_data)
      const later = fake.complete(checkout.order_id, { status: 'completed' });
      expect(done.transaction.id).toBe(later.transaction.id);
      const res = await webhook(fake.webhook('subscription.created', later.subscription!));
      expect(res.status).toBe(200);
      expect((await subscriptionOf(t.tenantId)).token).toBe(later.subscription!.id);
    });

    it("a renewal is Paddle's: recorded from its transaction.completed (the period moves); our scheduler never charges it", async () => {
      const t = await freeOrg('pd-renew');
      const { subscription } = await paid(t);
      const before = await subscriptionOf(t.tenantId);
      // our renewal job at the renewal date charges nothing (Paddle renews)
      const posts = fake.requests.length;
      const run = await engine.runRenewals(new Date(before.current_period_end.getTime() - HOUR), {
        only: [before.id],
      });
      expect(run).toMatchObject({ charged: 0, approvals: 0 });
      // right after the period end too (Paddle's renewal gets a margin to arrive)
      const run2 = await engine.runRenewals(new Date(before.current_period_end.getTime() + HOUR), {
        only: [before.id],
      });
      expect(run2).toMatchObject({ charged: 0, ended: 0 });
      expect(fake.requests.length).toBe(posts);
      const renewal = fake.renew(subscription!.id as string);
      const res = await webhook(fake.webhook('transaction.completed', renewal));
      expect([res.status, res.body.outcome]).toEqual([200, 'paid']);
      const after = await subscriptionOf(t.tenantId);
      expect(after.status).toBe('active');
      expect(after.current_period_start.toISOString()).toBe(
        before.current_period_end.toISOString(),
      );
      expect(after.current_period_end.toISOString()).toBe(
        (renewal.billing_period as { ends_at: string }).ends_at,
      );
      const pays = await paymentsOf(t.tenantId);
      expect(pays.map((p) => [p.kind, p.status, p.provider_order_id])).toEqual([
        ['first', 'paid', expect.any(String)],
        ['renewal', 'paid', renewal.id],
      ]);
      expect(await invoiceRows(t.tenantId)).toEqual([]);
      expect((await t.admin.get('/v1/plan/invoices')).body.data).toHaveLength(2);
      // the same renewal posted again (Paddle retries): one payment
      expect((await webhook(fake.webhook('transaction.completed', renewal))).body.outcome).toBe(
        'unchanged',
      );
      expect(await paymentsOf(t.tenantId)).toHaveLength(2);
    });

    it('a failed renewal: past due starts the grace (update the payment method at Paddle); Paddle cancels; the grace ends: Free', async () => {
      const t = await freeOrg('pd-dunning');
      const { subscription } = await paid(t);
      const subId = subscription!.id as string;
      const failed = fake.renew(subId, { status: 'past_due' });
      // the failed transaction itself records nothing (Paddle retries it)
      expect((await webhook(fake.webhook('transaction.payment_failed', failed))).body.outcome).toBe(
        'pending',
      );
      const res = await webhook(
        fake.webhook('subscription.past_due', fake.subscriptions.get(subId)!),
      );
      expect([res.status, res.body.outcome]).toEqual([200, 'subscription_past_due']);
      const sub = await subscriptionOf(t.tenantId);
      expect(sub.status).toBe('grace');
      expect(sub.grace_ends_at.getTime()).toBe(sub.current_period_end.getTime() + 7 * DAY);
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.subscription).toMatchObject({
        status: 'grace',
        payment_state: 'payment_failed',
        approval_required: false,
        update_payment_url: expect.stringMatching(
          /^https:\/\/sandbox-buy\.paddle\.com\/subscription\/update\?/,
        ),
      });
      // "Approve your renewal" is not ours to do
      expect((await t.admin.post('/v1/plan/subscription/approve-renewal', {})).status).toBe(409);
      // Paddle gives up and cancels: ours still ends with the grace
      fake.setStatus(subId, 'canceled');
      expect(
        (await webhook(fake.webhook('subscription.canceled', fake.subscriptions.get(subId)!))).body
          .outcome,
      ).toBe('unchanged');
      const run = await engine.runRenewals(new Date(sub.grace_ends_at.getTime() + HOUR), {
        only: [sub.id],
      });
      expect(run.lapsed).toBe(1);
      expect(
        (await ownerSql(`select status from identity.plan_subscription where id = $1`, [sub.id]))
          .rows[0].status,
      ).toBe('lapsed');
      // the plan row's own rule: past the contract end and the grace, Free
      await ownerSql(
        `update identity.tenant_plan set contract_start = current_date - 60, contract_end = current_date - 30 where tenant_id = $1`,
        [t.tenantId],
      );
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    });

    it('cancel from our page cancels at Paddle at the period end (Paddle unreachable: nothing changes); the period ends: cancelled', async () => {
      const t = await freeOrg('pd-cancel');
      const { subscription } = await paid(t);
      const subId = subscription!.id as string;
      fake.failNext = { status: 503, count: 3 };
      const down = await t.admin.post('/v1/plan/subscription/cancel', {});
      expect([down.status, down.body.code]).toEqual([502, 'payment-provider-error']);
      fake.failNext = null;
      expect((await subscriptionOf(t.tenantId)).cancel_at_period_end).toBe(false);
      const res = await t.admin.post('/v1/plan/subscription/cancel', {});
      expect(res.status, res.raw).toBe(200);
      expect(res.body.subscription).toMatchObject({ cancel_at_period_end: true, renews_on: null });
      expect(
        fake.requests.filter((r) => r.path === `/subscriptions/${subId}/cancel`).map((r) => r.body),
      ).toEqual([{ effective_from: 'next_billing_period' }]);
      expect(fake.subscriptions.get(subId)!.scheduled_change).toMatchObject({ action: 'cancel' });
      // Paddle's subscription.updated (the scheduled cancellation) changes nothing more
      expect(
        (await webhook(fake.webhook('subscription.updated', fake.subscriptions.get(subId)!))).body
          .outcome,
      ).toBe('unchanged');
      const sub = await subscriptionOf(t.tenantId);
      const run = await engine.runRenewals(new Date(sub.current_period_end.getTime() + HOUR), {
        only: [sub.id],
      });
      expect(run.ended).toBe(1);
      expect(
        (await ownerSql(`select status from identity.plan_subscription where id = $1`, [sub.id]))
          .rows[0].status,
      ).toBe('cancelled');
    });

    it('a cancellation made at Paddle (its customer portal) reaches ours; undone there, undone here', async () => {
      const t = await freeOrg('pd-portal');
      const { subscription } = await paid(t);
      const subId = subscription!.id as string;
      const s = fake.subscriptions.get(subId)!;
      s.scheduled_change = {
        action: 'cancel',
        effective_at: (s.current_billing_period as { ends_at: string }).ends_at,
        resume_at: null,
      };
      expect((await webhook(fake.webhook('subscription.updated', s))).body.outcome).toBe(
        'subscription_cancel_scheduled',
      );
      expect((await subscriptionOf(t.tenantId)).cancel_at_period_end).toBe(true);
      s.scheduled_change = null;
      expect((await webhook(fake.webhook('subscription.updated', s))).body.outcome).toBe(
        'subscription_resumed',
      );
      expect((await subscriptionOf(t.tenantId)).cancel_at_period_end).toBe(false);
    });

    it('change plan changes the same Paddle subscription (prorated by Paddle with the next renewal)', async () => {
      const t = await freeOrg('pd-change');
      const { subscription } = await paid(t);
      const subId = subscription!.id as string;
      const transactions = fake.transactions.size;
      const res = await t.admin.post('/v1/plan/checkout', { plan: 'pro', interval: 'monthly' });
      expect(res.status, res.raw).toBe(200);
      expect(res.body.checkout).toBeUndefined();
      expect(res.body.plan.key).toBe('pro');
      expect(fake.transactions.size).toBe(transactions);
      const products = (
        await ownerSql(`select settings from identity.payment_provider where id = $1`, [providerId])
      ).rows[0].settings.product_ids;
      const patch = fake.requests
        .filter((r) => r.method === 'PATCH' && r.path === `/subscriptions/${subId}`)
        .at(-1)!;
      expect(patch.body).toMatchObject({
        proration_billing_mode: 'prorated_next_billing_period',
        items: [
          {
            quantity: 1,
            price: {
              product_id: products.pro,
              unit_price: { amount: '30000', currency_code: CUR },
            },
          },
        ],
      });
      expect(await subscriptionOf(t.tenantId)).toMatchObject({
        plan_key: 'pro',
        price: 30_000,
        status: 'active',
      });
      // the next renewal (Paddle's price, its proration included) is recorded at what Paddle charged
      const renewal = fake.renew(subId);
      expect((await webhook(fake.webhook('transaction.completed', renewal))).body.outcome).toBe(
        'paid',
      );
      expect((await paymentsOf(t.tenantId)).at(-1)).toMatchObject({
        kind: 'renewal',
        status: 'paid',
        total: 30_000,
      });
    });

    it('the operator refunds a Paddle payment: an adjustment (full or part, its tax in proportion), settled by adjustment.updated; no credit note of ours', async () => {
      const t = await freeOrg('pd-refund');
      await paid(t, { taxRate: 0.2 });
      const { op, creds } = await signedInOperator(app, 'paddle-refund');
      const detail = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
      const payment = detail.body.payments[0];
      expect(payment).toMatchObject({ provider: 'paddle', amount: 10_000, invoice_number: null });
      const url = `/v1/operator/organisations/${t.tenantId}/payments/${payment.id}/refund`;
      const key = `pd-${uniq().replace(/[^A-Za-z0-9]/g, '')}`;
      const part = await op.post(url, {
        amount: 2_500,
        reason: 'Goodwill.',
        idempotency_key: key,
        code: operatorCode(creds, 0),
      });
      expect(part.status, part.raw).toBe(200);
      expect(part.body.refund).toMatchObject({
        amount: 2_500,
        status: 'pending',
        credit_note_number: null,
      });
      const adjPart = [...fake.adjustments.values()].at(-1)!;
      expect(adjPart).toMatchObject({ action: 'refund', type: 'partial', reason: 'Goodwill.' });
      // 2,500 of 10,000 before tax: 3,000 of the 12,000 Paddle charged
      expect((adjPart.items as Array<{ amount: string; type: string }>)[0]).toMatchObject({
        type: 'partial',
        amount: '3000',
      });
      fake.approve(adjPart.id as string);
      const settled = await webhook(
        fake.webhook('adjustment.updated', fake.adjustments.get(adjPart.id as string)!),
      );
      expect(settled.body.outcome).toBe('refund_processed');
      const rest = await op.post(url, {
        reason: 'Customer left.',
        idempotency_key: `${key}b`,
        code: operatorCode(creds, 1),
      });
      expect(rest.status, rest.raw).toBe(200);
      expect(rest.body.refund).toMatchObject({ amount: 7_500, status: 'pending' });
      const adjRest = [...fake.adjustments.values()].at(-1)!;
      expect(adjRest.type).toBe('partial');
      fake.approve(adjRest.id as string, 'rejected');
      expect(
        (
          await webhook(
            fake.webhook('adjustment.updated', fake.adjustments.get(adjRest.id as string)!),
          )
        ).body.outcome,
      ).toBe('refund_failed');
      expect(await invoiceRows(t.tenantId)).toEqual([]);
      // the invoice list says Paddle credited it
      const inv = (await t.admin.get('/v1/plan/invoices')).body.data[0];
      expect(inv).toMatchObject({ issuer: 'paddle', status: 'credited' });
    });

    it('a refund of the whole payment is a full adjustment', async () => {
      const t = await freeOrg('pd-refund-full');
      await paid(t);
      const { op, creds } = await signedInOperator(app, 'paddle-full');
      const payment = (await op.get(`/v1/operator/organisations/${t.tenantId}/plan`)).body
        .payments[0];
      const res = await op.post(
        `/v1/operator/organisations/${t.tenantId}/payments/${payment.id}/refund`,
        {
          reason: 'Full refund.',
          idempotency_key: `pf-${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
          code: operatorCode(creds, 0),
        },
      );
      expect(res.status, res.raw).toBe(200);
      expect([...fake.adjustments.values()].at(-1)).toMatchObject({
        type: 'full',
        reason: 'Full refund.',
      });
    });

    it('webhook signature: a wrong secret, a stale timestamp, a malformed header are refused; a replayed event changes nothing', async () => {
      const t = await freeOrg('pd-hooks');
      const checkout = await startCheckout(t);
      const done = fake.complete(checkout.order_id);
      const wrong = await webhook(
        fake.webhook('transaction.completed', done.transaction, {
          secret: 'pdl_ntfset_not_the_secret_x',
        }),
      );
      expect([wrong.status, wrong.body.code]).toEqual([400, 'payment-verification-failed']);
      const stale = await webhook(
        fake.webhook('transaction.completed', done.transaction, { ts: Date.now() - 10 * 60_000 }),
      );
      expect(stale.status).toBe(400);
      const signed = fake.webhook('transaction.completed', done.transaction);
      const tampered = await webhook({
        body: signed.body.replace('"completed"', '"canceled"'),
        headers: signed.headers,
      });
      expect(tampered.status).toBe(400);
      const noHeader = await webhook({
        body: signed.body,
        headers: { 'content-type': 'application/json' },
      });
      expect(noHeader.status).toBe(400);
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
      // the good one, then the same event again (a replay inside the window): once
      expect((await webhook(signed)).body.outcome).toBe('paid');
      expect((await webhook(signed)).body.outcome).toBe('duplicate');
      // an event we do not act on
      const other = await webhook(
        fake.webhook('customer.updated', { id: 'ctm_01aaaaaaaaaaaaaaaaaaaaaaaa' }),
      );
      expect([other.status, other.body.outcome]).toEqual([200, 'ignored']);
    });

    it("a customer in India never buys through Paddle: refused before the checkout (address in India), or refunded after it (Paddle's address in India)", async () => {
      const t = await freeOrg('pd-india');
      const transactions = fake.transactions.size;
      const res = await t.admin.post(
        '/v1/plan/checkout',
        { plan: 'starter', interval: 'monthly' },
        { headers: { 'x-forwarded-for': IP_INDIA } },
      );
      expect([res.status, res.body.code, res.body.reason, res.body.currency]).toEqual([
        409,
        'payment-location-mismatch',
        'located_in_india',
        CUR,
      ]);
      expect(res.body.detail).toContain('Nothing was charged');
      expect(fake.transactions.size).toBe(transactions);
      expect(await paymentsOf(t.tenantId)).toEqual([]);

      // Paddle's checkout collected an address in India: refunded in full through Paddle, its subscription ended
      const u = await freeOrg('pd-india-after');
      const { subscription, outcome } = await paid(u, { country: 'IN' });
      expect(outcome).toBe('location_refused');
      const [pay] = await paymentsOf(u.tenantId);
      expect(pay).toMatchObject({
        status: 'failed',
        refunded: 10_000,
        payer_country: 'IN',
        location: 'india',
        location_basis: 'billing_or_ip_india',
      });
      expect([...fake.adjustments.values()].at(-1)).toMatchObject({
        type: 'full',
        transaction_id: pay.provider_order_id,
      });
      expect(fake.subscriptions.get(subscription!.id as string)!.status).toBe('canceled');
      const plan = (await u.admin.get('/v1/plan')).body;
      expect(plan.plan.key).toBe('free');
      expect(plan.location_refusal).toMatchObject({ reason: 'located_in_india', currency: CUR });
      expect(await invoiceRows(u.tenantId)).toEqual([]);
    });
  },
);
