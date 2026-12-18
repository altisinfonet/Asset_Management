import 'reflect-metadata';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BillingEngine, STRIPE_CURRENCIES } from '../../src/billing/index.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { FakeStripe, stripeSettings } from '../support/fake-stripe.js';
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
  setCurrencyRules,
  signedInOperator,
} from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** This suite's paying country (its rule never matches the other suites' checkouts) and its test currency. */
const COUNTRY = ROUTING_COUNTRY.stripe;
const CUR = 'XDR';
/** Documentation addresses (RFC 5737) the fixture database places in India and in the United States. */
const IP_INDIA = '198.51.100.7';
const IP_US = '203.0.113.9';

type Obj = Record<string, unknown>;

/**
 * Stripe Billing for customers OUTSIDE India (ED-99, founder decisions 2026-12-18), against a FAKE Stripe (the shapes
 * of Stripe's API reference, never the real one) and the real database (direct and through PgBouncer): the provider
 * added in the operator console and its connection test (the account, the two products); the checkout as a Stripe
 * Checkout Session at our price the browser is sent to; the payment confirmed by the page or recorded from the
 * webhooks in any order, with OUR invoice (we are the seller: our series, an export of services, Stripe Tax shown
 * apart); the renewal recorded from Stripe's `invoice.paid` with our invoice (our scheduler never charges); a failed
 * renewal: the grace, then Free; cancel and change of plan through Stripe; the operator's refund through Stripe with
 * our credit note; the webhook's signature (several `v1`, stale, tampered) and replay; a customer in India refused
 * before or after the payment; another organisation never sees or confirms another's payment.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `Stripe, for customers outside India (ED-99; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let fake: FakeStripe;
    let engine: BillingEngine;
    let providerId = '';
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      fake = await new FakeStripe().start();
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        ...stripeSettings(fake),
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
      const { op, creds } = await signedInOperator(app, 'stripe');
      const priced = await op.put(`/v1/operator/prices/${CUR}`, {
        prices: {
          starter: { monthly: 10_000, yearly: 100_000 },
          pro: { monthly: 30_000, yearly: 300_000 },
        },
        code: operatorCode(creds, 0),
      });
      if (priced.status !== 200) throw new Error(`not priced: ${priced.raw}`);
      await setCurrencyRules([[COUNTRY, CUR]]);
      const added = await op.post('/v1/operator/payment-providers', {
        kind: 'stripe',
        label: `Stripe test ${uniq()}`,
        key_id: fake.publishableKey,
        secrets: { secret_key: fake.secretKey, webhook_secret: fake.webhookSecret },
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
      await setCurrencyRules([[COUNTRY, null]]);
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
        legal_name: 'Stripe Test GmbH',
        address_line1: '1 Market Street',
        city: 'Somewhere',
        country: COUNTRY,
        email: `accounts-${uniq()}@example.org`,
      });
      if (res.status !== 200) throw new Error(`billing details: ${res.raw}`);
      return t;
    };

    const startCheckout = async (t: TenantFixture, ip = IP_US) => {
      const res = await t.admin.post(
        '/v1/plan/checkout',
        { plan: 'starter', interval: 'monthly' },
        { headers: { 'x-forwarded-for': ip } },
      );
      expect(res.status, res.raw).toBe(200);
      return res.body.checkout as {
        checkout_id: string;
        order_id: string;
        key_id: string;
        provider: string;
        environment: string;
        redirect_url: string;
        amount: number;
        currency: string;
      };
    };

    async function webhook(signed: { body: string; headers: Record<string, string> }) {
      const url = `/v1/billing/webhooks/${providerId}`;
      const res = await app.inject({
        method: 'POST',
        url,
        payload: signed.body,
        headers: { ...signed.headers, 'x-forwarded-for': '203.0.113.62' },
      });
      observe('POST', url, res.statusCode);
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
    }

    /** The customer pays on Stripe Checkout; Stripe posts `checkout.session.completed`. */
    async function paid(t: TenantFixture, opts: Parameters<FakeStripe['complete']>[1] = {}) {
      const checkout = await startCheckout(t);
      const done = fake.complete(checkout.order_id, opts);
      const res = await webhook(fake.webhook('checkout.session.completed', done.session));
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
          `select id::text as id, kind, status, amount_total::int as total, amount_tax::int as tax,
                provider_amount_total::int as charged, provider_order_id, provider_payment_id, payer_country,
                card_country, refunded_amount::int as refunded, location, location_basis
           from identity.billing_payment where tenant_id = $1 order by created_at`,
          [tenantId],
        )
      ).rows;

    const invoiceRows = async (tenantId: string) =>
      (
        await ownerSql(
          `select id::text as id, kind, number, supply_type, place_of_supply, sac, currency,
                amount_taxable::int as taxable, igst::int as igst, amount_total::int as total,
                foreign_tax_amount::int as foreign_tax, foreign_tax_label
           from identity.billing_invoice where tenant_id = $1 order by created_at`,
          [tenantId],
        )
      ).rows;

    const lastRequest = (method: string, path: string) =>
      fake.requests.filter((r) => r.method === method && r.path === path).at(-1);

    const productIds = async (): Promise<{ starter: string; pro: string }> =>
      (await ownerSql(`select settings from identity.payment_provider where id = $1`, [providerId]))
        .rows[0].settings.product_ids;

    // ------------------------------------------------------------------------------------ the tests

    it('the console: Stripe is built (publishable key, secret key, signing secret); the test reads the account and prepares the products once', async () => {
      const { op, creds } = await signedInOperator(app, 'stripe-console');
      const list = await op.get('/v1/operator/payment-providers');
      expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'stripe')).toMatchObject({
        kind: 'stripe',
        available: true,
        secrets: ['secret_key', 'webhook_secret'],
        currencies: [...STRIPE_CURRENCIES],
      });
      const mine = list.body.data.find((p: { id: string }) => p.id === providerId);
      expect(mine).toMatchObject({
        kind: 'stripe',
        mode: 'test',
        settings: {
          currencies: [CUR],
          stripe_tax: false,
          account_country: 'IN',
          account_currency: 'INR',
        },
      });
      const products = await productIds();
      expect(products).toEqual({
        starter: expect.stringMatching(/^prod_/),
        pro: expect.stringMatching(/^prod_/),
      });
      expect(fake.products.get(products.starter)).toMatchObject({
        tax_code: 'txcd_10103001',
      });
      const created = lastRequest('POST', '/v1/products')!;
      expect(created.headers['stripe-version']).toBe('2024-06-20');
      expect(created.headers['idempotency-key']).toMatch(/^at-product-/);
      // a second test finds them again (no new products)
      const count = fake.products.size;
      expect(
        (await op.post(`/v1/operator/payment-providers/${providerId}/test`)).body.last_test.ok,
      ).toBe(true);
      expect(fake.products.size).toBe(count);
      // INR is never Stripe's (founder decision 2026-12-18: India pays INR with our GST through the Indian providers)
      const inr = await op.post('/v1/operator/payment-providers', {
        kind: 'stripe',
        label: 'Rupees',
        key_id: fake.publishableKey,
        secrets: { secret_key: fake.secretKey, webhook_secret: fake.webhookSecret },
        settings: { currencies: ['INR'] },
        code: operatorCode(creds, 0),
      });
      expect([inr.status, inr.body.errors?.[0]?.code]).toEqual([422, 'currency-unsupported']);
      // a live publishable key with a test secret key: the test says so (and it cannot be enabled)
      const mixed = await op.post('/v1/operator/payment-providers', {
        kind: 'stripe',
        label: 'Mixed keys',
        key_id: `pk_live_${'a'.repeat(24)}`,
        secrets: { secret_key: fake.secretKey, webhook_secret: fake.webhookSecret },
        code: operatorCode(creds, 1),
      });
      expect(mixed.status, mixed.raw).toBe(201);
      expect(mixed.body.mode).toBe('live');
      expect(mixed.body.settings.currencies).toEqual(['USD', 'EUR', 'GBP']);
      const tested = await op.post(`/v1/operator/payment-providers/${mixed.body.id}/test`);
      expect(tested.body.last_test.ok).toBe(false);
      expect((await op.post(`/v1/operator/payment-providers/${mixed.body.id}/enable`)).status).toBe(
        409,
      );
      expect((await op.del(`/v1/operator/payment-providers/${mixed.body.id}`)).status).toBe(204);
      // a wrong secret key is refused by Stripe (another operator: each code is accepted once)
      const second = await signedInOperator(app, 'stripe-console-2');
      const wrong = await second.op.post('/v1/operator/payment-providers', {
        kind: 'stripe',
        label: 'Wrong key',
        key_id: fake.publishableKey,
        secrets: { secret_key: `sk_test_${'b'.repeat(30)}`, webhook_secret: fake.webhookSecret },
        code: operatorCode(second.creds, 0),
      });
      expect(wrong.status, wrong.raw).toBe(201);
      const wrongTest = await op.post(`/v1/operator/payment-providers/${wrong.body.id}/test`);
      expect(wrongTest.body.last_test.error).toContain('Stripe refused the secret key (test mode)');
      expect((await op.del(`/v1/operator/payment-providers/${wrong.body.id}`)).status).toBe(204);
      // never a secret in the answers
      const again = JSON.stringify((await op.get('/v1/operator/payment-providers')).body);
      expect(again).not.toContain(fake.secretKey);
      expect(again).not.toContain(fake.webhookSecret);
    });

    it('checkout: a Stripe Checkout Session at our price; paid: active, renewed by Stripe, OUR invoice (our series, an export of services)', async () => {
      const t = await freeOrg('st-checkout');
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.currency).toBe(CUR);
      expect(plan.payment_providers.map((p: { kind: string }) => p.kind)).toEqual(['stripe']);
      const checkout = await startCheckout(t);
      expect(checkout).toMatchObject({
        provider: 'stripe',
        key_id: fake.publishableKey,
        amount: 10_000,
      });
      expect(checkout.order_id).toMatch(/^cs_/);
      expect(checkout.redirect_url).toMatch(/^https:\/\//);
      const created = lastRequest('POST', '/v1/checkout/sessions')!;
      const products = await productIds();
      expect(created.body).toMatchObject({
        mode: 'subscription',
        client_reference_id: checkout.checkout_id,
        billing_address_collection: 'required',
        line_items: [
          {
            quantity: '1',
            price_data: {
              currency: 'xdr',
              product: products.starter,
              unit_amount: '10000',
              recurring: { interval: 'month' },
            },
          },
        ],
        metadata: { at_payment: checkout.checkout_id, at_tenant: t.tenantId },
        subscription_data: { metadata: { at_payment: checkout.checkout_id } },
      });
      expect(created.body!.automatic_tax).toBeUndefined();
      expect(String((created.body!.subscription_data as Obj).description)).toContain(
        'the tax invoice is issued by Asset Tracker',
      );
      expect(String(created.body!.success_url)).toContain(
        `checkout=${checkout.checkout_id}&provider=stripe&result=paid`,
      );
      expect(created.headers['idempotency-key']).toBe(`at-checkout-${checkout.checkout_id}`);
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');

      const done = fake.complete(checkout.order_id, { country: 'DE', cardCountry: 'DE' });
      const res = await webhook(fake.webhook('checkout.session.completed', done.session));
      expect([res.status, res.body.outcome]).toEqual([200, 'paid']);
      const after = (await t.admin.get('/v1/plan')).body;
      expect(after.plan.key).toBe('starter');
      expect(after.subscription).toMatchObject({
        provider: 'stripe',
        merchant_of_record: null,
        renewed_by: 'stripe',
        status: 'active',
        approval_required: false,
      });
      const sub = await subscriptionOf(t.tenantId);
      expect(sub).toMatchObject({ billed_externally: true, token: done.subscription.id });
      const [pay] = await paymentsOf(t.tenantId);
      expect(pay).toMatchObject({
        kind: 'first',
        status: 'paid',
        total: 10_000,
        tax: 0,
        provider_order_id: checkout.order_id,
        card_country: 'DE',
        location: 'abroad',
        location_basis: 'card_abroad',
      });
      // OUR invoice (we sell through Stripe): our series, an export of services (zero-rated under LUT, place of
      // supply outside India, SAC 998314), in the payment's currency; listed as ours, never "issued by Stripe"
      const [inv] = await invoiceRows(t.tenantId);
      expect(inv).toMatchObject({
        kind: 'invoice',
        number: expect.stringMatching(/^AT\/\d{4}\/\d{5}$/),
        supply_type: 'export',
        place_of_supply: 'Outside India',
        sac: '998314',
        currency: CUR,
        taxable: 10_000,
        igst: 0,
        total: 10_000,
        foreign_tax: null,
      });
      const listed = (await t.admin.get('/v1/plan/invoices')).body.data;
      expect(listed).toEqual([
        expect.objectContaining({ issuer: 'asset_tracker', number: inv.number, foreign_tax: null }),
      ]);
      const pdf = await t.admin.get(`/v1/plan/invoices/${inv.id}/pdf`);
      expect([pdf.status, pdf.raw.startsWith('%PDF')]).toEqual([200, true]);
      // the same event again changes nothing
      expect(
        (await webhook(fake.webhook('checkout.session.completed', done.session))).body.outcome,
      ).toBe('unchanged');
      expect(await invoiceRows(t.tenantId)).toHaveLength(1);
    });

    it('the page confirms after Stripe Checkout sends it back: the session is fetched (unpaid: refused); another organisation can never confirm it', async () => {
      const t = await freeOrg('st-confirm');
      const checkout = await startCheckout(t);
      const early = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect([early.status, early.body.code]).toEqual([400, 'payment-verification-failed']);
      fake.complete(checkout.order_id);
      const other = await freeOrg('st-other');
      const foreign = await other.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect(foreign.status).toBeGreaterThanOrEqual(400);
      expect((await other.admin.get('/v1/plan')).body.plan.key).toBe('free');
      const confirmed = await t.admin.post('/v1/plan/checkout/confirm', {
        checkout_id: checkout.checkout_id,
      });
      expect(confirmed.status, confirmed.raw).toBe(200);
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('starter');
      const [inv] = await invoiceRows(t.tenantId);
      expect((await other.admin.get(`/v1/plan/invoices/${inv.id}/pdf`)).status).toBe(404);
    });

    it('events out of order: the subscription first, the first invoice.paid next, the session last: paid once, one invoice', async () => {
      const t = await freeOrg('st-order');
      const checkout = await startCheckout(t);
      const done = fake.complete(checkout.order_id);
      expect(
        (await webhook(fake.webhook('customer.subscription.created', done.subscription))).status,
      ).toBe(200);
      const inv = await webhook(fake.webhook('invoice.paid', done.invoice));
      expect([inv.status, inv.body.outcome]).toEqual([200, 'paid']);
      expect((await subscriptionOf(t.tenantId)).token).toBe(done.subscription.id);
      expect(
        (await webhook(fake.webhook('checkout.session.completed', done.session))).body.outcome,
      ).toBe('unchanged');
      expect(await paymentsOf(t.tenantId)).toHaveLength(1);
      expect(await invoiceRows(t.tenantId)).toHaveLength(1);
    });

    it("a renewal is Stripe's: recorded from invoice.paid with OUR next invoice; our scheduler never charges it", async () => {
      const t = await freeOrg('st-renew');
      const { subscription } = await paid(t);
      const before = await subscriptionOf(t.tenantId);
      const calls = fake.requests.length;
      const run = await engine.runRenewals(new Date(before.current_period_end.getTime() - HOUR), {
        only: [before.id],
      });
      expect(run.charged).toBe(0);
      expect(fake.requests.length).toBe(calls);
      const renewal = fake.renew(subscription.id as string);
      const res = await webhook(fake.webhook('invoice.paid', renewal));
      expect([res.status, res.body.outcome]).toEqual([200, 'paid']);
      const after = await subscriptionOf(t.tenantId);
      expect(after.status).toBe('active');
      expect(after.current_period_start.toISOString()).toBe(
        before.current_period_end.toISOString(),
      );
      const pays = await paymentsOf(t.tenantId);
      expect(pays.map((p) => [p.kind, p.status])).toEqual([
        ['first', 'paid'],
        ['renewal', 'paid'],
      ]);
      const invoices = await invoiceRows(t.tenantId);
      expect(invoices.map((i) => [i.kind, i.supply_type])).toEqual([
        ['invoice', 'export'],
        ['invoice', 'export'],
      ]);
      expect(invoices[1]!.number).not.toBe(invoices[0]!.number);
      // Stripe also sends invoice.payment_succeeded, and retries: one payment
      expect(
        (await webhook(fake.webhook('invoice.payment_succeeded', renewal))).body.outcome,
      ).not.toBe('paid');
      expect(await paymentsOf(t.tenantId)).toHaveLength(2);
    });

    it('a failed renewal: past due starts the grace; the grace ends: Free, and Stripe stops collecting', async () => {
      const t = await freeOrg('st-dunning');
      const { subscription } = await paid(t);
      const subId = subscription.id as string;
      const failed = fake.renew(subId, { fail: true });
      expect((await webhook(fake.webhook('invoice.payment_failed', failed))).status).toBe(200);
      const res = await webhook(
        fake.webhook('customer.subscription.updated', fake.subscriptions.get(subId)!),
      );
      expect([res.status, res.body.outcome]).toEqual([200, 'subscription_past_due']);
      const sub = await subscriptionOf(t.tenantId);
      expect(sub.status).toBe('grace');
      expect(sub.grace_ends_at.getTime()).toBeGreaterThan(Date.now() + 6 * DAY - HOUR);
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.subscription).toMatchObject({ status: 'grace', approval_required: false });
      expect(plan.subscription.update_payment_url).toBe(failed.hosted_invoice_url);
      expect((await t.admin.post('/v1/plan/subscription/approve-renewal', {})).status).toBe(409);
      // no invoice of ours for a payment that failed
      expect(await invoiceRows(t.tenantId)).toHaveLength(1);
      const run = await engine.runRenewals(new Date(sub.grace_ends_at.getTime() + HOUR), {
        only: [sub.id],
      });
      expect(run.lapsed).toBe(1);
      expect(fake.subscriptions.get(subId)!.status).toBe('canceled');
      await ownerSql(
        `update identity.tenant_plan set contract_start = current_date - 60, contract_end = current_date - 30 where tenant_id = $1`,
        [t.tenantId],
      );
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    });

    it('cancel from our page: at Stripe at the period end (Stripe unreachable: nothing changes); a cancellation made at Stripe reaches ours', async () => {
      const t = await freeOrg('st-cancel');
      const { subscription } = await paid(t);
      const subId = subscription.id as string;
      fake.failNext = { status: 503, count: 3 };
      const down = await t.admin.post('/v1/plan/subscription/cancel', {});
      expect([down.status, down.body.code]).toEqual([502, 'payment-provider-error']);
      fake.failNext = null;
      expect((await subscriptionOf(t.tenantId)).cancel_at_period_end).toBe(false);
      const res = await t.admin.post('/v1/plan/subscription/cancel', {});
      expect(res.status, res.raw).toBe(200);
      expect(res.body.subscription).toMatchObject({ cancel_at_period_end: true, renews_on: null });
      expect(lastRequest('POST', `/v1/subscriptions/${subId}`)!.body).toEqual({
        cancel_at_period_end: 'true',
      });
      const sub = await subscriptionOf(t.tenantId);
      const run = await engine.runRenewals(new Date(sub.current_period_end.getTime() + HOUR), {
        only: [sub.id],
      });
      expect(run.ended).toBe(1);

      const u = await freeOrg('st-portal');
      const other = await paid(u);
      const s = fake.subscriptions.get(other.subscription.id as string)!;
      s.cancel_at_period_end = true;
      expect((await webhook(fake.webhook('customer.subscription.updated', s))).body.outcome).toBe(
        'subscription_cancel_scheduled',
      );
      expect((await subscriptionOf(u.tenantId)).cancel_at_period_end).toBe(true);
      s.cancel_at_period_end = false;
      expect((await webhook(fake.webhook('customer.subscription.updated', s))).body.outcome).toBe(
        'subscription_resumed',
      );
    });

    it('change plan in the same period changes the same Stripe subscription (proration with the next invoice); another period is a new checkout', async () => {
      const t = await freeOrg('st-change');
      const { subscription } = await paid(t);
      const subId = subscription.id as string;
      const sessions = fake.sessions.size;
      const res = await t.admin.post('/v1/plan/checkout', { plan: 'pro', interval: 'monthly' });
      expect(res.status, res.raw).toBe(200);
      expect(res.body.checkout).toBeUndefined();
      expect(res.body.plan.key).toBe('pro');
      expect(fake.sessions.size).toBe(sessions);
      const products = await productIds();
      expect(lastRequest('POST', `/v1/subscriptions/${subId}`)!.body).toMatchObject({
        proration_behavior: 'create_prorations',
        items: [{ price_data: { product: products.pro, unit_amount: '30000', currency: 'xdr' } }],
      });
      expect(await subscriptionOf(t.tenantId)).toMatchObject({ plan_key: 'pro', price: 30_000 });
      const renewal = fake.renew(subId);
      expect((await webhook(fake.webhook('invoice.paid', renewal))).body.outcome).toBe('paid');
      expect((await paymentsOf(t.tenantId)).at(-1)).toMatchObject({
        kind: 'renewal',
        status: 'paid',
        total: renewal.subtotal as number,
      });
      // yearly: Stripe would start a new period at once, so a new checkout
      const yearly = await t.admin.post('/v1/plan/checkout', { plan: 'pro', interval: 'yearly' });
      expect(yearly.status, yearly.raw).toBe(200);
      expect(yearly.body.checkout).toMatchObject({ provider: 'stripe', amount: 300_000 });
    });

    it('the operator refunds a Stripe payment: a refund of its charge, OUR credit note, settled by refund.updated', async () => {
      const t = await freeOrg('st-refund');
      const { invoice } = await paid(t);
      const { op, creds } = await signedInOperator(app, 'stripe-refund');
      const payment = (await op.get(`/v1/operator/organisations/${t.tenantId}/plan`)).body
        .payments[0];
      expect(payment).toMatchObject({ provider: 'stripe', amount: 10_000 });
      const url = `/v1/operator/organisations/${t.tenantId}/payments/${payment.id}/refund`;
      const key = `st-${uniq().replace(/[^A-Za-z0-9]/g, '')}`;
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
        credit_note_number: expect.any(String),
      });
      const refund = [...fake.refunds.values()].at(-1)!;
      expect(refund).toMatchObject({ charge: invoice.charge, amount: 2_500 });
      fake.refundStatus(refund.id as string, 'succeeded');
      expect(
        (await webhook(fake.webhook('refund.updated', fake.refunds.get(refund.id as string)!))).body
          .outcome,
      ).toBe('refund_processed');
      const rest = await op.post(url, {
        reason: 'Customer left.',
        idempotency_key: `${key}b`,
        code: operatorCode(creds, 1),
      });
      expect(rest.status, rest.raw).toBe(200);
      expect(rest.body.refund).toMatchObject({ amount: 7_500 });
      const restRefund = [...fake.refunds.values()].at(-1)!;
      expect(restRefund.amount).toBe(7_500);
      fake.refundStatus(restRefund.id as string, 'failed');
      expect(
        (await webhook(fake.webhook('refund.failed', fake.refunds.get(restRefund.id as string)!)))
          .body.outcome,
      ).toBe('refund_failed');
      expect((await invoiceRows(t.tenantId)).map((i) => i.kind)).toEqual([
        'invoice',
        'credit_note',
        'credit_note',
      ]);
    });

    it("Stripe Tax on: the tax of the customer's country on top of our price, shown apart on our invoice (never as GST)", async () => {
      const { op, creds } = await signedInOperator(app, 'stripe-tax');
      const on = await op.patch(`/v1/operator/payment-providers/${providerId}`, {
        settings: { stripe_tax: true },
        code: operatorCode(creds, 0),
      });
      expect(on.status, on.raw).toBe(200);
      expect(on.body.settings.stripe_tax).toBe(true);
      try {
        const t = await freeOrg('st-tax');
        const checkout = await startCheckout(t);
        expect(lastRequest('POST', '/v1/checkout/sessions')!.body).toMatchObject({
          automatic_tax: { enabled: 'true' },
        });
        const done = fake.complete(checkout.order_id, {
          country: 'DE',
          cardCountry: 'DE',
          taxRate: 0.19,
        });
        expect(
          (await webhook(fake.webhook('checkout.session.completed', done.session))).body.outcome,
        ).toBe('paid');
        const [pay] = await paymentsOf(t.tenantId);
        expect(pay).toMatchObject({ total: 10_000, tax: 0, charged: 11_900 });
        const [inv] = await invoiceRows(t.tenantId);
        expect(inv).toMatchObject({
          supply_type: 'export',
          total: 10_000,
          igst: 0,
          foreign_tax: 1_900,
          foreign_tax_label: expect.stringContaining('19'),
        });
        const listed = (await t.admin.get('/v1/plan/invoices')).body.data[0];
        expect(listed.foreign_tax).toMatchObject({ amount: 1_900 });
        expect((await t.admin.get(`/v1/plan/invoices/${inv.id}/pdf`)).status).toBe(200);
        // a refund of half our price gives back half of all Stripe charged; the credit note takes half the tax
        const payment = (await op.get(`/v1/operator/organisations/${t.tenantId}/plan`)).body
          .payments[0];
        const r = await op.post(
          `/v1/operator/organisations/${t.tenantId}/payments/${payment.id}/refund`,
          {
            amount: 5_000,
            reason: 'Half.',
            idempotency_key: `sx-${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
            code: operatorCode(creds, 1),
          },
        );
        expect(r.status, r.raw).toBe(200);
        expect([...fake.refunds.values()].at(-1)!.amount).toBe(5_950);
        const notes = await invoiceRows(t.tenantId);
        expect(notes[1]).toMatchObject({ kind: 'credit_note', total: 5_000, foreign_tax: 950 });
      } finally {
        const again = await signedInOperator(app, 'stripe-tax-off');
        const off = await again.op.patch(`/v1/operator/payment-providers/${providerId}`, {
          settings: { stripe_tax: false },
          code: operatorCode(again.creds, 0),
        });
        expect(off.status, off.raw).toBe(200);
      }
    });

    it('webhook signature: a wrong secret, a stale timestamp, a tampered body, no header are refused; several v1 (a rolled secret) pass; a replay changes nothing', async () => {
      const t = await freeOrg('st-hooks');
      const checkout = await startCheckout(t);
      const done = fake.complete(checkout.order_id);
      const wrong = await webhook(
        fake.webhook('checkout.session.completed', done.session, {
          secrets: ['whsec_not_the_secret_x'],
        }),
      );
      expect([wrong.status, wrong.body.code]).toEqual([400, 'payment-verification-failed']);
      const stale = await webhook(
        fake.webhook('checkout.session.completed', done.session, { ts: Date.now() - 10 * 60_000 }),
      );
      expect(stale.status).toBe(400);
      const signed = fake.webhook('checkout.session.completed', done.session);
      const tampered = await webhook({
        body: signed.body.replace('"complete"', '"expired"'),
        headers: signed.headers,
      });
      expect(tampered.status).toBe(400);
      const noHeader = await webhook({
        body: signed.body,
        headers: { 'content-type': 'application/json' },
      });
      expect(noHeader.status).toBe(400);
      expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
      // while a secret is rolled Stripe signs with both: either v1 may match
      const rolled = fake.webhook('checkout.session.completed', done.session, {
        secrets: ['whsec_the_old_one_x', fake.webhookSecret],
      });
      expect((await webhook(rolled)).body.outcome).toBe('paid');
      expect((await webhook(rolled)).body.outcome).toBe('duplicate');
      const other = await webhook(
        fake.webhook('customer.updated', { id: 'cus_AAAAAAAAAAAA', object: 'customer' }),
      );
      expect([other.status, other.body.outcome]).toEqual([200, 'ignored']);
    });

    it('a customer in India never pays through Stripe: refused before the checkout (connection in India), or refunded after it (a card issued in India)', async () => {
      const t = await freeOrg('st-india');
      const sessions = fake.sessions.size;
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
      expect(res.body.detail).toContain('Stripe is offered only to customers outside India');
      expect(fake.sessions.size).toBe(sessions);
      expect(await paymentsOf(t.tenantId)).toEqual([]);

      const u = await freeOrg('st-india-after');
      const { subscription, outcome, invoice } = await paid(u, { cardCountry: 'IN' });
      expect(outcome).toBe('location_refused');
      const [pay] = await paymentsOf(u.tenantId);
      expect(pay).toMatchObject({
        status: 'failed',
        refunded: 10_000,
        card_country: 'IN',
        location: 'india',
        location_basis: 'card_india',
      });
      expect([...fake.refunds.values()].at(-1)).toMatchObject({ charge: invoice.charge });
      expect(fake.subscriptions.get(subscription.id as string)!.status).toBe('canceled');
      const plan = (await u.admin.get('/v1/plan')).body;
      expect(plan.plan.key).toBe('free');
      expect(plan.location_refusal).toMatchObject({
        reason: 'card_issued_in_india',
        currency: CUR,
      });
      expect(await invoiceRows(u.tenantId)).toEqual([]);
    });
  },
);
