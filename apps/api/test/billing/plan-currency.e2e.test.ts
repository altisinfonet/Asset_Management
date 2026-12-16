import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeProviderControl, ProviderRegistry } from '../../src/billing/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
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

/**
 * The suite's own countries and currency: the e2e files share one database, so it never prices a real currency (the
 * other suites' test countries default to USD and would switch from the INR fallback). XBC stands in for USD: every
 * rule of 0.8.2 is about "not INR". ISO 4217 X-codes are never a real currency.
 */
const PAYING = ROUTING_COUNTRY.planCurrencyPaying;
const DEFAULT = ROUTING_COUNTRY.planCurrencyDefault;
const FALLBACK = ROUTING_COUNTRY.planCurrencyFallback;
const CUR = 'XBC';
const PHONE = '+14155550100';

/**
 * Payers outside India (0.8.2, ED-88 note), on the real database (direct and through PgBouncer): why the prices are in
 * this currency (the billing country, the default country, the INR fallback) and the tax sentence; UPI AutoPay only in
 * INR (`method: upi` refused with 422 at /method for another currency, `payment_methods` without it); a provider only
 * for the currencies of its "Currencies accepted" (INR by default; the kind's own list checked; audited), and "no way
 * to pay in XBC online yet" when none takes the payer's currency.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `payers outside India: currency, tax note, methods and providers by currency (0.8.2; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    /** A server with console providers only (no built-in fake): a currency nobody takes has no payment option. */
    let consoleApp: NestFastifyApplication;
    let tenancy: TenancyService;
    const ownProviders: string[] = [];

    beforeAll(async () => {
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        BILLING_SUPPLIER_STATE_CODE: '19',
        BILLING_DEFAULT_COUNTRY: 'IN',
        ENTITLEMENTS_CACHE_SECONDS: '0',
      }));
      ({ app: consoleApp } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        BILLING_SUPPLIER_STATE_CODE: '19',
        BILLING_DEFAULT_COUNTRY: DEFAULT,
        PAYMENT_PROVIDER: 'razorpay',
        ENTITLEMENTS_CACHE_SECONDS: '0',
      }));
      tenancy = newTenancy();
      // XBC: Starter monthly and yearly, Pro monthly; the payer's country pays in it (the operator's exception)
      const { op, creds } = await signedInOperator(app, 'plan-currency');
      const priced = await op.put(`/v1/operator/prices/${CUR}`, {
        prices: {
          starter: { monthly: 10_000, yearly: 100_000 },
          pro: { monthly: 30_000, yearly: null },
        },
        code: operatorCode(creds, 0),
      });
      expect(priced.status, priced.raw).toBe(200);
      // the console-only server's default country pays in INR (its own currency, USD, would fall back to INR)
      for (const [country, currency] of [
        [PAYING, CUR],
        [DEFAULT, 'INR'],
      ] as const) {
        await ownerSql(
          `insert into identity.billing_currency_rule (country, currency, updated_by) values ($1, $2, 'test')
           on conflict (country) do update set currency = excluded.currency`,
          [country, currency],
        );
      }
    });

    afterAll(async () => {
      for (const id of ownProviders) await retireProvider(id);
      await ownerSql(`delete from identity.plan_price where currency = $1`, [CUR]);
      await ownerSql(`delete from identity.billing_currency_rule where country in ($1, $2)`, [
        PAYING,
        DEFAULT,
      ]);
      await consoleApp?.close();
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    beforeEach(() => {
      fakeProviderControl.charge = 'paid';
      fakeProviderControl.connection = 'ok';
      fakeProviderControl.phone = 'card';
      fakeProviderControl.checkout = 'paid';
      // 0.8.3: the provider says nothing about the card (an Indian card outside INR is refused: payment-location.e2e)
      fakeProviderControl.international = null;
      fakeProviderControl.cardCountry = null;
    });

    const freeOrg = (label: string, on = app): Promise<TenantFixture> =>
      createTenant(on, tenancy, label, { plan: 'free' });

    const billingIn = async (t: TenantFixture, country: string) => {
      const res = await t.admin.put('/v1/plan/billing-details', {
        legal_name: 'Paying Abroad Inc',
        address_line1: '1 Market Street',
        city: 'Elsewhere',
        country,
        email: `accounts-${uniq()}@example.org`,
        phone: PHONE,
      });
      expect(res.status, res.raw).toBe(200);
    };

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select s.id::text as id, s.status, s.currency, s.price::int as price, m.method
             from identity.plan_subscription s
             left join identity.payment_mandate m on m.id = s.mandate_id
            where s.tenant_id = $1 order by s.created_at desc limit 1`,
          [tenantId],
        )
      ).rows[0];

    async function addFakeProvider(
      on: NestFastifyApplication,
      label: string,
      currencies?: string[],
    ): Promise<string> {
      const { op, creds } = await signedInOperator(on, 'plan-currency');
      const res = await op.post('/v1/operator/payment-providers', {
        kind: 'fake',
        label,
        secrets: { webhook_secret: randomBytes(16).toString('hex') },
        ...(currencies ? { settings: { currencies } } : {}),
        code: operatorCode(creds, 0),
      });
      expect(res.status, res.raw).toBe(201);
      ownProviders.push(res.body.id);
      expect((await op.post(`/v1/operator/payment-providers/${res.body.id}/test`)).status).toBe(
        200,
      );
      expect((await op.post(`/v1/operator/payment-providers/${res.body.id}/enable`)).status).toBe(
        200,
      );
      return res.body.id;
    }

    it('without billing details: the default country (India), INR, the GST note, card or UPI AutoPay', async () => {
      const t = await freeOrg('cur-default');
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan).toMatchObject({
        currency: 'INR',
        currency_reason: 'default_country',
        paying_country: 'IN',
        wanted_currency: 'INR',
        tax_note: 'gst',
        no_payment_option: false,
        checkout_available: true,
      });
      expect(plan.payment_methods).toEqual(['card', 'upi']);
    });

    it("the INR fallback: the paying country's own currency (USD) has no price yet", async () => {
      const t = await freeOrg('cur-fallback');
      await billingIn(t, FALLBACK);
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan).toMatchObject({
        currency: 'INR',
        currency_reason: 'fallback',
        paying_country: FALLBACK,
        wanted_currency: 'USD',
        // the prices are in INR: before GST, GST added (a card issued abroad gets it back)
        tax_note: 'gst',
      });
      // INR: UPI AutoPay is offered as before
      expect(plan.payment_methods).toEqual(['card', 'upi']);
    });

    it('a payer in another currency: why, before tax, card only; method upi refused (422 at /method)', async () => {
      const t = await freeOrg('cur-abroad');
      await billingIn(t, PAYING);
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan).toMatchObject({
        currency: CUR,
        currency_reason: 'billing_country',
        paying_country: PAYING,
        wanted_currency: CUR,
        tax_note: 'before_tax',
        no_payment_option: false,
        checkout_available: true,
      });
      // UPI AutoPay only in INR: card alone (no choice to show); a card always needs the mobile number
      expect(plan.payment_methods).toEqual(['card']);
      expect(plan.phone_required).toBe(true);
      for (const p of plan.payment_providers) expect(p.methods).toEqual(['card']);
      expect(plan.offers.find((o: { key: string }) => o.key === 'starter').prices.monthly).toEqual({
        amount: 10_000,
        currency: CUR,
      });

      const upi = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'upi' });
      expect([upi.status, upi.body.code]).toEqual([422, 'validation']);
      expect(upi.body.errors).toEqual([
        expect.objectContaining({ pointer: '/method', code: 'method-unavailable' }),
      ]);
      expect(upi.body.errors[0].message).toContain('INR only');
      // refused before anything is recorded
      expect(await subscriptionOf(t.tenantId)).toBeUndefined();

      // no method: a card (never UPI AutoPay), an export without GST
      const paid = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
      expect(paid.status, paid.raw).toBe(200);
      expect(await subscriptionOf(t.tenantId)).toMatchObject({
        status: 'active',
        currency: CUR,
        price: 10_000,
        method: 'card',
      });
      const inv = await ownerSql(
        `select currency, supply_type, amount_total::int as total from identity.billing_invoice where tenant_id = $1`,
        [t.tenantId],
      );
      expect(inv.rows).toEqual([{ currency: CUR, supply_type: 'export', total: 10_000 }]);
      // "Approve your renewal" offers the same: card only for this currency
      const view = (await t.admin.get('/v1/plan')).body.subscription;
      expect(view.payment_methods).toEqual(['card']);
    });

    it('a provider is offered only for the currencies it accepts (INR by default); the setting is checked and audited', async () => {
      const inrOnly = await addFakeProvider(app, `INR only ${uniq()}`);
      await addRoute(inrOnly, { country: PAYING });
      const registry = app.get(ProviderRegistry);
      // INR only: skipped for XBC (the built-in fake of this development server takes it instead)
      expect((await registry.eligible(CUR, PAYING)).map((p) => p.id)).not.toContain(inrOnly);
      expect((await registry.eligible('INR', PAYING)).map((p) => p.id)).toEqual([inrOnly]);
      const t = await freeOrg('cur-provider');
      await billingIn(t, PAYING);
      let plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.payment_providers.map((p: { id: string | null }) => p.id)).not.toContain(inrOnly);
      const chosen = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        provider_id: inrOnly,
      });
      expect([chosen.status, chosen.body.errors?.[0]]).toMatchObject([
        422,
        { pointer: '/provider_id', code: 'provider-unavailable' },
      ]);

      // the operator adds XBC to its "Currencies accepted": offered, card only
      const { op, creds } = await signedInOperator(app, 'plan-currency-accept');
      const list = await op.get('/v1/operator/payment-providers');
      expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'payu').currencies).toEqual([
        'INR',
      ]);
      expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'razorpay').currencies).toBe(
        null,
      );
      expect(
        list.body.data.find((p: { id: string }) => p.id === inrOnly).settings.currencies,
      ).toEqual(['INR']);
      const accept = await op.patch(`/v1/operator/payment-providers/${inrOnly}`, {
        settings: { currencies: ['INR', CUR] },
      });
      expect(accept.status, accept.raw).toBe(200);
      // the method restriction is kept: only the currencies changed
      expect(accept.body.settings).toEqual({ method: null, currencies: ['INR', CUR] });
      const audit = await ownerSql(
        `select detail from identity.operator_audit
          where operator_id = $1 and action = 'operator.billing.provider_updated'`,
        [creds.id],
      );
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].detail).toMatchObject({
        before: { currencies: ['INR'] },
        after: { currencies: ['INR', CUR] },
      });
      plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.payment_providers[0]).toMatchObject({ id: inrOnly, methods: ['card'] });
      const paid = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        provider_id: inrOnly,
      });
      expect(paid.status, paid.raw).toBe(200);

      // a currency the kind cannot take is refused (PayU: INR only), nothing saved
      const payu = await op.post('/v1/operator/payment-providers', {
        kind: 'payu',
        label: `PayU dollars ${uniq()}`,
        mode: 'test',
        key_id: 'gtKFFx',
        secrets: { salt: 'eCwWELxi-test-only' },
        settings: { currencies: ['USD'] },
        code: operatorCode(creds, 1),
      });
      expect([payu.status, payu.body.errors?.[0]]).toMatchObject([
        422,
        { pointer: '/settings/currencies/0', code: 'currency-unsupported' },
      ]);
      // leaves with the test: it now takes XBC for XJ, which the next test needs nobody to
      await retireProvider(inrOnly);
    });

    it('no provider takes the currency: no payment option (a console-only server); INR still works', async () => {
      const provider = await addFakeProvider(consoleApp, `Console INR ${uniq()}`);
      await addRoute(provider, { country: DEFAULT });
      await addRoute(provider, { country: PAYING, currency: CUR });
      const t = await freeOrg('cur-none', consoleApp);
      await billingIn(t, PAYING);
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan).toMatchObject({
        currency: CUR,
        currency_reason: 'billing_country',
        checkout_available: false,
        no_payment_option: true,
        payment_providers: [],
        payment_methods: [],
      });
      const refused = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
      expect([refused.status, refused.body.code]).toEqual([403, 'checkout-unavailable']);
      expect(refused.body.detail).toContain(`pay in ${CUR}`);
      // an organisation paying in INR (the default country) is offered the provider
      const inr = await freeOrg('cur-none-inr', consoleApp);
      const inrPlan = (await inr.admin.get('/v1/plan')).body;
      expect(inrPlan).toMatchObject({
        currency: 'INR',
        currency_reason: 'default_country',
        paying_country: DEFAULT,
        checkout_available: true,
        no_payment_option: false,
      });
      expect(inrPlan.payment_providers.map((p: { id: string }) => p.id)).toEqual([provider]);
    });
  },
);
