import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BillingEngine,
  fakeProviderControl,
  PRICE_NOTICE_DAYS,
  ProviderRegistry,
} from '../../src/billing/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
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
  setCurrencyRules,
  signedInOperator,
  withCurrencyRulesLock,
} from './support.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/**
 * The suite's own "countries" and currency: the e2e files share one database and run side by side, so this suite never
 * prices a real currency (other suites pay in INR, and their test countries would switch to USD, EUR or GBP once those
 * had prices). XTS is ISO 4217's code "reserved for testing".
 */
const PAYING = ROUTING_COUNTRY.pricesPaying;
const CHOOSING = ROUTING_COUNTRY.pricesChoosing;
const CUR = 'XTS';

/**
 * Plan decision 37 (ED-88), on the real database (direct and through PgBouncer): the operator's price list (the code
 * asked again, audited, a currency added and removed), the currency of a paying country (the default, the operator's
 * exception, INR while unpriced, "not available in your currency"), a price increase reaching an existing
 * subscription only after its 30-day notice (mailed; the clock injected into the renewals) and a decrease at the next
 * renewal; the customer's choice of payment provider (the availability list in order, `provider_id` checked, the
 * approval of a renewal moving the subscription to another provider, Create an organisation).
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `prices and the choice of provider (ED-88; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let engine: BillingEngine;
    const sent: OutgoingMail[] = [];
    /** Recipients whose mail the transport refuses (AUDIT B.159: a notice that failed to send). */
    const failMailTo = new Set<string>();
    const ownProviders: string[] = [];

    beforeAll(async () => {
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        BILLING_SUPPLIER_STATE_CODE: '19',
        BILLING_DEFAULT_COUNTRY: CHOOSING,
        ENTITLEMENTS_CACHE_SECONDS: '0',
      }));
      tenancy = newTenancy();
      engine = app.get(BillingEngine);
      const transport = app.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        if (failMailTo.has(mail.to)) throw new Error('the mail server is down');
        sent.push(mail);
        return { messageId: `m-${sent.length}` };
      });
    });

    afterAll(async () => {
      for (const id of ownProviders) await retireProvider(id);
      await ownerSql(`delete from identity.plan_price where currency = $1`, [CUR]);
      await setCurrencyRules([
        [PAYING, null],
        [CHOOSING, null],
      ]);
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    beforeEach(() => {
      fakeProviderControl.charge = 'paid';
      fakeProviderControl.connection = 'ok';
      fakeProviderControl.phone = 'card';
    });

    const freeOrg = (label: string): Promise<TenantFixture> =>
      createTenant(app, tenancy, label, { plan: 'free' });
    /** A fresh operator (each authenticator code is accepted once). */
    const operator = () => signedInOperator(app, 'prices');

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select s.id::text as id, s.status, s.currency, s.price::int as price, s.current_period_end,
                s.next_charge_at, s.mandate_id::text as mandate_id, s.provider_id::text as provider_id
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
          where s.tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];

    const xtsPrices = (starterMonthly: number | null, proMonthly: number | null = null) => ({
      starter: { monthly: starterMonthly, yearly: null },
      pro: { monthly: proMonthly, yearly: null },
    });

    async function setXts(prices: ReturnType<typeof xtsPrices>) {
      const { op, creds } = await operator();
      const res = await op.put(`/v1/operator/prices/${CUR}`, {
        prices,
        code: operatorCode(creds, 0),
      });
      expect(res.status, res.raw).toBe(200);
      return { res, creds };
    }

    /**
     * The operator's currency exceptions, keeping the other rules as they are. The PUT replaces the whole list: read
     * and put back under the suites' lock, so another suite's rule added or removed meanwhile is never undone (AUDIT
     * B.115).
     */
    async function setException(country: string, currency: string | null) {
      const { op } = await operator();
      return withCurrencyRulesLock(async () => {
        const now = await op.get('/v1/operator/prices');
        const kept = now.body.country_currencies
          .filter((r: { country: string }) => r.country !== country)
          .map((r: { country: string; currency: string }) => ({
            country: r.country,
            currency: r.currency,
          }));
        const res = await op.put('/v1/operator/country-currencies', {
          rules: currency ? [...kept, { country, currency }] : kept,
        });
        expect(res.status, res.raw).toBe(200);
        return res;
      });
    }

    async function addFakeProvider(label: string): Promise<string> {
      const { op, creds } = await operator();
      const res = await op.post('/v1/operator/payment-providers', {
        kind: 'fake',
        label,
        secrets: { webhook_secret: randomBytes(16).toString('hex') },
        code: operatorCode(creds, 0),
      });
      expect(res.status, res.raw).toBe(201);
      ownProviders.push(res.body.id);
      expect((await op.post(`/v1/operator/payment-providers/${res.body.id}/test`)).status).toBe(
        200,
      );
      return res.body.id;
    }

    async function route(providerId: string, country: string, currency: string | null = null) {
      await addRoute(providerId, { country, currency });
    }

    async function enable(providerId: string) {
      const { op } = await operator();
      const res = await op.post(`/v1/operator/payment-providers/${providerId}/enable`);
      expect(res.status, res.raw).toBe(200);
    }

    // ------------------------------------------------------------------------------------ the list

    it('the price list: seeded with the INR prices; a currency set with the code again, audited, removed', async () => {
      const { op, creds } = await operator();
      const list = await op.get('/v1/operator/prices');
      expect(list.status, list.raw).toBe(200);
      expect(list.body).toMatchObject({ fallback_currency: 'INR', notice_days: PRICE_NOTICE_DAYS });
      expect(list.body.currencies[0]).toBe('INR');
      const inr = list.body.prices.filter((p: { currency: string }) => p.currency === 'INR');
      expect(
        inr.map((p: { plan: string; interval: string; amount: number; tax: string }) => [
          p.plan,
          p.interval,
          p.amount,
          p.tax,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ['starter', 'monthly', 349_900, 'before_tax'],
          ['starter', 'yearly', 3_499_000, 'before_tax'],
          ['pro', 'monthly', 1_099_900, 'before_tax'],
          ['pro', 'yearly', 10_999_000, 'before_tax'],
        ]),
      );
      expect(list.body.default_currencies).toEqual(
        expect.arrayContaining([
          { currency: 'INR', countries: ['IN'] },
          { currency: 'GBP', countries: ['GB'] },
          { currency: 'USD', countries: null },
        ]),
      );
      // no code, a wrong code: refused; the wrong one is audited
      const missing = await op.put(`/v1/operator/prices/${CUR}`, { prices: xtsPrices(1900) });
      expect(missing.status).toBe(422);
      const wrong = await op.put(`/v1/operator/prices/${CUR}`, {
        prices: xtsPrices(1900),
        code: '000000',
      });
      expect([wrong.status, wrong.body.code]).toEqual([422, 'mfa-invalid-code']);
      const bad = await op.put('/v1/operator/prices/xts', {
        prices: xtsPrices(1900),
        code: operatorCode(creds, 0),
      });
      expect(bad.status).toBe(400);
      const set = await op.put(`/v1/operator/prices/${CUR}`, {
        prices: xtsPrices(1900, 5900),
        code: operatorCode(creds, 0),
      });
      expect(set.status, set.raw).toBe(200);
      expect(set.body.notices).toEqual([]);
      expect(set.body.currencies).toContain(CUR);
      expect(set.body.prices.filter((p: { currency: string }) => p.currency === CUR)).toMatchObject(
        [
          { plan: 'pro', interval: 'monthly', amount: 5900, existing_amount: null },
          { plan: 'starter', interval: 'monthly', amount: 1900, existing_from: null },
        ],
      );
      // the payment routing page reads the same priced currencies (0.7.2 warnings)
      expect((await op.get('/v1/operator/payment-routing')).body.priced_currencies).toContain(CUR);
      const audit = await ownerSql(
        `select outcome, detail::text as detail from identity.operator_audit
        where operator_id = $1 and action = 'operator.billing.prices_updated' order by at`,
        [creds.id],
      );
      expect(audit.rows.map((r) => r.outcome)).toEqual(['failed', 'succeeded']);
      expect(audit.rows[1].detail).toContain('"to": 5900');
      // removed (every price null): gone from the list
      const { res: removed } = await setXts(xtsPrices(null, null));
      expect(removed.body.currencies).not.toContain(CUR);
    });

    it("a paying country's currency: INR while unpriced; the operator's exception; a plan without a price is not available", async () => {
      const t = await freeOrg('price-currency');
      const details = await t.admin.put('/v1/plan/billing-details', {
        legal_name: 'Paying Abroad Ltd',
        address_line1: '1 Main Street',
        city: 'Elsewhere',
        country: PAYING,
        email: `accounts-${uniq()}@example.org`,
        // 0.8.2: outside INR the first payment is by card, and a card e-mandate needs the mobile number
        phone: '+14155550100',
      });
      expect(details.status, details.raw).toBe(200);
      // XG defaults to USD, which has no price: INR as in 0.7.x
      let plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.currency).toBe('INR');
      expect(plan.offers.find((o: { key: string }) => o.key === 'starter').prices.monthly).toEqual({
        amount: 349_900,
        currency: 'INR',
      });
      // the operator says XG pays in XTS, which has Starter monthly only
      await setXts(xtsPrices(1900));
      await setException(PAYING, CUR);
      plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.currency).toBe(CUR);
      const offer = (k: string) => plan.offers.find((o: { key: string }) => o.key === k).prices;
      expect(offer('starter')).toEqual({ monthly: { amount: 1900, currency: CUR }, yearly: null });
      expect(offer('pro')).toEqual({ monthly: null, yearly: null });
      // not available in this currency: refused before anything is recorded
      const pro = await t.admin.post('/v1/plan/checkout', { plan: 'pro' });
      expect([pro.status, pro.body.code]).toEqual([403, 'checkout-unavailable']);
      expect(await subscriptionOf(t.tenantId)).toBeUndefined();
      // Starter monthly in XTS: an export (outside India), no GST
      const paid = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
      expect(paid.status, paid.raw).toBe(200);
      const sub = await subscriptionOf(t.tenantId);
      expect(sub).toMatchObject({ status: 'active', currency: CUR, price: 1900 });
      const inv = await ownerSql(
        `select currency, supply_type, amount_total::int as total from identity.billing_invoice where tenant_id = $1`,
        [t.tenantId],
      );
      expect(inv.rows).toEqual([{ currency: CUR, supply_type: 'export', total: 1900 }]);
    });

    it('an increase reaches an existing subscription only after its 30-day notice (mailed); a decrease at the next renewal', async () => {
      await setXts(xtsPrices(1900));
      await setException(PAYING, CUR);
      const t = await freeOrg('price-notice');
      const email = `accounts-${uniq()}@example.org`;
      await t.admin.put('/v1/plan/billing-details', {
        legal_name: 'Notice Ltd',
        address_line1: '2 Main Street',
        city: 'Elsewhere',
        country: PAYING,
        email,
        phone: '+14155550100',
      });
      expect((await t.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
      const sub = await subscriptionOf(t.tenantId);
      // the period ends in 10 days (within the notice that follows)
      const end = new Date(Date.now() + 10 * DAY);
      await ownerSql(
        `update identity.plan_subscription set current_period_end = $2, next_charge_at = $3 where id = $1`,
        [sub.id, end, new Date(end.getTime() - 48 * HOUR)],
      );
      const before = sent.length;
      const { res } = await setXts(xtsPrices(2900));
      expect(res.body.notices).toHaveLength(1);
      const notice = res.body.notices[0];
      expect(notice).toMatchObject({
        plan: 'starter',
        interval: 'monthly',
        currency: CUR,
        from: 1900,
        to: 2900,
      });
      // every subscription of the shared database in XTS Starter monthly is told (other runs' are gone)
      expect(notice.subscriptions).toBeGreaterThanOrEqual(1);
      expect(notice.mailed).toBe(notice.subscriptions);
      const existingFrom = new Date(notice.existing_from).getTime();
      expect(existingFrom - Date.now()).toBeGreaterThan((PRICE_NOTICE_DAYS - 1) * DAY);
      const mail = sent.slice(before).find((m) => m.to === email);
      expect(mail?.subject).toContain('The price of your Starter plan changes on');
      expect(mail?.text).toContain('keep the current price');
      const listed = res.body.prices.find(
        (p: { currency: string; plan: string; interval: string }) =>
          p.currency === CUR && p.plan === 'starter' && p.interval === 'monthly',
      );
      expect(listed).toMatchObject({ amount: 2900, existing_amount: 1900 });
      // new checkouts: the new price at once
      expect(
        (await t.admin.get('/v1/plan')).body.offers.find(
          (o: { key: string }) => o.key === 'starter',
        ).prices.monthly.amount,
      ).toBe(2900);
      // the renewal inside the notice: the old price (the clock injected)
      let r = await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      expect(r.charged).toBe(1);
      const amounts = async () =>
        (
          await ownerSql(
            `select amount_total::int as total from identity.billing_payment
            where subscription_id = $1 and status = 'paid' order by created_at`,
            [sub.id],
          )
        ).rows.map((x) => x.total);
      expect(await amounts()).toEqual([1900, 1900]);
      // the next one starts after the notice ended: the new price
      const end2: Date = (await subscriptionOf(t.tenantId)).current_period_end;
      expect(end2.getTime()).toBeGreaterThanOrEqual(existingFrom);
      // the saved payment method was set up for at most 19.00: above it, the customer approves the renewal once (a new
      // saved payment method for the new amount), as for any renewal above the mandate's maximum
      r = await engine.runRenewals(new Date(end2.getTime() - 47 * HOUR), { only: [sub.id] });
      expect(r.approvals).toBe(1);
      const view = (await t.admin.get('/v1/plan')).body.subscription;
      expect(view).toMatchObject({ approval_required: true, renewal_amount: 2900, currency: CUR });
      const approved = await t.admin.post('/v1/plan/subscription/approve-renewal');
      expect(approved.status, approved.raw).toBe(200);
      expect(await amounts()).toEqual([1900, 1900, 2900]);
      // a decrease: no notice, the next renewal pays it
      const { res: lower } = await setXts(xtsPrices(1500));
      expect(lower.body.notices).toEqual([]);
      const end3: Date = (await subscriptionOf(t.tenantId)).current_period_end;
      r = await engine.runRenewals(new Date(end3.getTime() - 47 * HOUR), { only: [sub.id] });
      expect(r.charged).toBe(1);
      expect(await amounts()).toEqual([1900, 1900, 2900, 1500]);
    });

    it('AUDIT B.159 (H3): a notice that failed to send is sent again by the job; the old price until 30 days after it', async () => {
      // a fresh price (no increase under way from the suite's earlier changes)
      await setXts(xtsPrices(null));
      await setXts(xtsPrices(1900));
      await setException(PAYING, CUR);
      const t = await freeOrg('price-notice-retry');
      const email = `accounts-${uniq()}@example.org`;
      await t.admin.put('/v1/plan/billing-details', {
        legal_name: 'Late Notice Ltd',
        address_line1: '3 Main Street',
        city: 'Elsewhere',
        country: PAYING,
        email,
        phone: '+14155550100',
      });
      expect((await t.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
      const sub = await subscriptionOf(t.tenantId);
      const notices = async () =>
        (
          await ownerSql(
            `select sent_at, effective_from, attempts from identity.price_notice where subscription_id = $1`,
            [sub.id],
          )
        ).rows;
      // the increase while this customer's mail fails
      failMailTo.add(email);
      let res;
      try {
        ({ res } = await setXts(xtsPrices(2900)));
      } finally {
        failMailTo.delete(email);
      }
      expect(res.body.notices).toHaveLength(1);
      expect(res.body.notices[0].mailed).toBeLessThan(res.body.notices[0].subscriptions);
      const noticeMail = () =>
        sent.find(
          (m) => m.to === email && m.subject.includes('The price of your Starter plan changes on'),
        );
      expect(noticeMail()).toBeUndefined();
      expect(await notices()).toMatchObject([{ sent_at: null, effective_from: null, attempts: 1 }]);
      const existingFrom = new Date(res.body.notices[0].existing_from).getTime();
      // a renewal starting after the list's 30 days, before the notice went out: the old price. The job (its clock
      // injected, after the list's date) sends the notice first, then renews.
      const end = new Date(existingFrom + 2 * DAY);
      await ownerSql(
        `update identity.plan_subscription set current_period_end = $2, next_charge_at = $3 where id = $1`,
        [sub.id, end, new Date(end.getTime() - 48 * HOUR)],
      );
      failMailTo.add(email);
      let r;
      try {
        r = await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      } finally {
        failMailTo.delete(email);
      }
      expect(r.charged).toBe(1);
      const amounts = async () =>
        (
          await ownerSql(
            `select amount_total::int as total from identity.billing_payment
            where subscription_id = $1 and status = 'paid' order by created_at`,
            [sub.id],
          )
        ).rows.map((x) => x.total);
      expect(await amounts()).toEqual([1900, 1900]);
      expect((await notices())[0]).toMatchObject({ sent_at: null, attempts: 2 });
      // an hour later the job tries again and the mail goes out: 30 days from that mail
      const mailedAt = new Date(end.getTime() - 45 * HOUR);
      const synced = await engine.syncPriceNotices(mailedAt, { only: [sub.id] });
      expect(synced).toEqual({ subscriptions: 1, mailed: 1 });
      expect(noticeMail()).toBeDefined();
      const [row] = await notices();
      expect(row.sent_at).toEqual(mailedAt);
      expect(row.effective_from.getTime()).toBe(mailedAt.getTime() + PRICE_NOTICE_DAYS * DAY);
      // sent once: the next run has nothing to send
      expect(
        await engine.syncPriceNotices(new Date(mailedAt.getTime() + 2 * HOUR), { only: [sub.id] }),
      ).toEqual({
        subscriptions: 1,
        mailed: 0,
      });
      // a renewal starting before the notice's 30 days: still the old price
      const end2: Date = (await subscriptionOf(t.tenantId)).current_period_end;
      expect(end2.getTime()).toBeLessThan(row.effective_from.getTime());
      r = await engine.runRenewals(new Date(end2.getTime() - 47 * HOUR), { only: [sub.id] });
      expect(r.charged).toBe(1);
      expect(await amounts()).toEqual([1900, 1900, 1900]);
      // the one after: the new price (above the saved payment method's maximum, approved once)
      const end3: Date = (await subscriptionOf(t.tenantId)).current_period_end;
      expect(end3.getTime()).toBeGreaterThanOrEqual(row.effective_from.getTime());
      r = await engine.runRenewals(new Date(end3.getTime() - 47 * HOUR), { only: [sub.id] });
      expect(r.approvals).toBe(1);
      expect((await t.admin.get('/v1/plan')).body.subscription).toMatchObject({
        approval_required: true,
        renewal_amount: 2900,
      });
    });

    // ------------------------------------------------------------------------- choosing the provider

    it('the customer chooses among the providers offered (in the operator order, the first preselected); provider_id is checked', async () => {
      const a = await addFakeProvider(`Choice A ${uniq()}`);
      const b = await addFakeProvider(`Choice B ${uniq()}`);
      // 0.8.2: A accepts XTS besides INR; B keeps the default (INR only), so it is never offered for XTS
      const { op } = await operator();
      const accepts = await op.patch(`/v1/operator/payment-providers/${a}`, {
        settings: { currencies: ['INR', CUR] },
      });
      expect(accepts.status, accepts.raw).toBe(200);
      expect(accepts.body.settings).toEqual({ method: null, currencies: ['INR', CUR] });
      // A for any currency, B for any currency (it takes INR only), B for INR, A again (offered once)
      await route(a, CHOOSING);
      await route(b, CHOOSING);
      await route(b, CHOOSING, 'INR');
      await route(a, CHOOSING, 'INR');
      await enable(a);
      await enable(b);
      const registry = app.get(ProviderRegistry);
      expect((await registry.eligible('INR', CHOOSING)).map((p) => p.id)).toEqual([a, b]);
      expect((await registry.eligible('XTS', CHOOSING)).map((p) => p.id)).toEqual([a]);
      expect((await registry.route('INR', CHOOSING))?.id).toBe(a);

      const t = await freeOrg('price-choice');
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.currency).toBe('INR');
      expect(plan.payment_providers).toEqual([
        {
          id: a,
          kind: 'fake',
          label: 'Test payment provider',
          methods: ['card', 'upi'],
          phone_required: false,
        },
        {
          id: b,
          kind: 'fake',
          label: 'Test payment provider',
          methods: ['card', 'upi'],
          phone_required: false,
        },
      ]);
      const unknown = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        provider_id: uuidv7(),
      });
      expect([unknown.status, unknown.body.errors?.[0]]).toMatchObject([
        422,
        { pointer: '/provider_id', code: 'provider-unavailable' },
      ]);
      expect(await subscriptionOf(t.tenantId)).toBeUndefined();
      const chosen = await t.admin.post('/v1/plan/checkout', { plan: 'starter', provider_id: b });
      expect(chosen.status, chosen.raw).toBe(200);
      expect((await subscriptionOf(t.tenantId)).provider_id).toBe(b);
      // left out: the first
      const t2 = await freeOrg('price-choice-default');
      expect((await t2.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
      expect((await subscriptionOf(t2.tenantId)).provider_id).toBe(a);

      // "Approve your renewal" through the other provider: the subscription and its saved payment method move there
      const t3 = await freeOrg('price-choice-renewal');
      expect(
        (await t3.admin.post('/v1/plan/checkout', { plan: 'pro', interval: 'yearly' })).status,
      ).toBe(200);
      const sub = await subscriptionOf(t3.tenantId);
      expect(sub.provider_id).toBe(a);
      const oldToken = (
        await ownerSql(`select provider_token_id from identity.payment_mandate where id = $1`, [
          sub.mandate_id,
        ])
      ).rows[0].provider_token_id;
      const end: Date = sub.current_period_end;
      await engine.runRenewals(new Date(end.getTime() - 7 * DAY + HOUR), { only: [sub.id] });
      const view = (await t3.admin.get('/v1/plan')).body.subscription;
      expect(view.approval_required).toBe(true);
      expect(view.payment_providers.map((p: { id: string }) => p.id)).toEqual([a, b]);
      const refused = await t3.admin.post('/v1/plan/subscription/approve-renewal', {
        provider_id: uuidv7(),
      });
      expect([refused.status, refused.body.errors?.[0]?.pointer]).toEqual([422, '/provider_id']);
      fakeProviderControl.cancelledMandates.length = 0;
      const approved = await t3.admin.post('/v1/plan/subscription/approve-renewal', {
        provider_id: b,
      });
      expect(approved.status, approved.raw).toBe(200);
      expect(approved.body.subscription).toMatchObject({ status: 'active', payment_state: 'paid' });
      const moved = await subscriptionOf(t3.tenantId);
      expect(moved.provider_id).toBe(b);
      expect(moved.mandate_id).not.toBe(sub.mandate_id);
      const mandates = await ownerSql(
        `select provider_id::text as provider_id, status from identity.payment_mandate where subscription_id = $1
        order by created_at`,
        [sub.id],
      );
      expect(mandates.rows).toEqual([
        { provider_id: a, status: 'cancelled' },
        { provider_id: b, status: 'active' },
      ]);
      // the old mandate was cancelled at ITS provider (A's adapter)
      expect(fakeProviderControl.cancelledMandates).toContain(oldToken);
      const renewal = await ownerSql(
        `select provider_id::text as provider_id from identity.billing_payment
        where subscription_id = $1 and kind = 'renewal' and status = 'paid'`,
        [sub.id],
      );
      expect(renewal.rows).toEqual([{ provider_id: b }]);
    });

    it('Create an organisation offers the same choice (the server default country) and takes provider_id', async () => {
      const providers = (await app.get(ProviderRegistry).eligible('INR', CHOOSING)).map(
        (p) => p.id,
      );
      expect(providers.length).toBeGreaterThanOrEqual(2);
      const t = await freeOrg('price-choice-inapp');
      const step = await t.admin.get('/v1/auth/new-organisation');
      expect(step.status, step.raw).toBe(200);
      expect(step.body.payment_providers.map((p: { id: string }) => p.id)).toEqual(providers);
      const wrong = await t.admin.post('/v1/auth/new-organisation', {
        organisation_name: `Chosen ${uniq()}`,
        plan: 'starter',
        provider_id: uuidv7(),
      });
      expect([wrong.status, wrong.body.errors?.[0]?.pointer]).toEqual([422, '/provider_id']);
      const name = `Chosen ${uniq()}`;
      const created = await t.admin.post('/v1/auth/new-organisation', {
        organisation_name: name,
        plan: 'starter',
        provider_id: providers[1],
      });
      expect(created.status, created.raw).toBe(201);
      const row = await ownerSql(
        `select s.provider_id::text as provider_id from identity.plan_subscription s
        join identity.signup_request r on r.id = s.signup_id
       where r.organisation_name = $1`,
        [name],
      );
      expect(row.rows).toEqual([{ provider_id: providers[1] }]);
    });
  },
);
