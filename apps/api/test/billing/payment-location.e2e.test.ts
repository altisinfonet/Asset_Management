import 'reflect-metadata';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingEngine, fakeProviderControl } from '../../src/billing/index.js';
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
import { operatorCode, ROUTING_COUNTRY, signedInOperator } from './support.js';

const HOUR = 3_600_000;
/** The suite's payer outside India and its test currency (ISO 4217 X-codes are never a real currency). */
const PAYING = ROUTING_COUNTRY.locationPaying;
const CUR = 'XBD';
const PHONE = '+14155550123';
/** Documentation addresses (RFC 5737) the fixture database places in India and in the United States. */
const IP_INDIA = '198.51.100.7';
const IP_US = '203.0.113.9';

/**
 * The customer's location from the evidence of a payment (0.8.3, founder decision 2026-12-16, ED-88 amendment, AUDIT
 * B.113), on the real database (direct and through PgBouncer) with the fake provider and a small IP-to-country fixture
 * database: an Indian card (or UPI, or no card country with an Indian IP or billing country) on a payment that is not
 * in INR is refunded in full, nothing is activated or invoiced, and the customer is told why; a foreign card is an
 * export; INR keeps the rules of 0.8.1 (an Indian card pays GST; a foreign card gets the GST back). A saved Indian
 * card is never charged in another currency at renewal. The evidence is stored with the payment and the invoice and
 * shown to the operator.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `payment location evidence (0.8.3; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let engine: BillingEngine;
    const sent: OutgoingMail[] = [];

    beforeAll(async () => {
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        BILLING_SUPPLIER_STATE_CODE: '19',
        BILLING_DEFAULT_COUNTRY: 'IN',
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
      const { op, creds } = await signedInOperator(app, 'location');
      const priced = await op.put(`/v1/operator/prices/${CUR}`, {
        prices: {
          starter: { monthly: 10_000, yearly: 100_000 },
          pro: { monthly: 30_000, yearly: null },
        },
        code: operatorCode(creds, 0),
      });
      expect(priced.status, priced.raw).toBe(200);
      await ownerSql(
        `insert into identity.billing_currency_rule (country, currency, updated_by) values ($1, $2, 'test')
       on conflict (country) do update set currency = excluded.currency`,
        [PAYING, CUR],
      );
    });

    afterAll(async () => {
      await ownerSql(`delete from identity.plan_price where currency = $1`, [CUR]);
      await ownerSql(`delete from identity.billing_currency_rule where country = $1`, [PAYING]);
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    beforeEach(() => {
      fakeProviderControl.charge = 'paid';
      fakeProviderControl.refund = 'processed';
      fakeProviderControl.connection = 'ok';
      fakeProviderControl.phone = 'card';
      fakeProviderControl.checkout = 'paid';
      fakeProviderControl.international = null;
      fakeProviderControl.cardCountry = null;
    });

    // ------------------------------------------------------------------------------------- helpers

    const freeOrg = (label: string): Promise<TenantFixture> =>
      createTenant(app, tenancy, label, { plan: 'free' });

    /** Billing details abroad (the suite's country, paying in XBD) or in India (West Bengal, the supplier's state). */
    const billingIn = async (t: TenantFixture, country: string) => {
      const res = await t.admin.put('/v1/plan/billing-details', {
        legal_name: 'Location Test Ltd',
        address_line1: '1 Market Street',
        city: 'Somewhere',
        country,
        ...(country === 'IN' ? { state_code: '19' } : {}),
        email: `accounts-${uniq()}@example.org`,
        phone: PHONE,
      });
      expect(res.status, res.raw).toBe(200);
    };

    const checkout = (t: TenantFixture, ip: string | null, body: object = {}) =>
      t.admin.post(
        '/v1/plan/checkout',
        { plan: 'starter', ...body },
        ip ? { headers: { 'x-forwarded-for': ip } } : {},
      );

    const paymentOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select p.id::text as id, p.status, p.currency, p.amount_total::int as total, p.amount_tax::int as tax,
                p.refunded_amount::int as refunded, p.billing_country, p.ip_country, p.card_country, p.location,
                p.location_basis, p.location_mismatch, p.failure_reason, s.status as subscription
           from identity.billing_payment p join identity.plan_subscription s on s.id = p.subscription_id
          where p.tenant_id = $1 and p.kind = 'first' order by p.created_at desc limit 1`,
          [tenantId],
        )
      ).rows[0];

    const invoicesOf = async (paymentId: string) =>
      (
        await ownerSql(
          `select kind, supply_type, amount_total::int as total, location_evidence from identity.billing_invoice
          where payment_id = $1 order by created_at`,
          [paymentId],
        )
      ).rows;

    // ------------------------------------------------------------------- refused: not INR, the customer in India

    it('not INR with an Indian card: refunded in full, no invoice, nothing activated, the customer told why', async () => {
      const t = await freeOrg('loc-card-in');
      await billingIn(t, PAYING);
      fakeProviderControl.international = false;
      const refunds = fakeProviderControl.refunds.length;
      const res = await checkout(t, IP_US);
      expect([res.status, res.body.code, res.body.reason, res.body.currency]).toEqual([
        409,
        'payment-location-mismatch',
        'card_issued_in_india',
        CUR,
      ]);
      expect(res.body.detail).toContain('Your card was issued in India');
      const pay = await paymentOf(t.tenantId);
      expect(pay).toMatchObject({
        status: 'failed',
        currency: CUR,
        total: 10_000,
        refunded: 10_000,
        billing_country: PAYING,
        ip_country: 'US',
        card_country: 'IN',
        location: 'india',
        location_basis: 'card_india',
        location_mismatch: true,
        subscription: 'abandoned',
      });
      expect(pay.failure_reason).toContain('issued in India');
      expect(fakeProviderControl.refunds.slice(refunds)).toEqual([
        expect.objectContaining({ amount: 10_000 }),
      ]);
      // no invoice kept as paid (and so no credit note)
      expect(await invoicesOf(pay.id)).toEqual([]);
      // the plan did not change; the page says why and what to do
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.plan.key).toBe('free');
      expect(plan.location_refusal).toMatchObject({
        reason: 'card_issued_in_india',
        currency: CUR,
      });
      // the operator audit has the refusal with its evidence
      const audit = await ownerSql(
        `select outcome, detail from identity.operator_audit
        where action = 'operator.billing.payment_refunded' and detail->>'payment_id' = $1`,
        [pay.id],
      );
      expect(audit.rows).toEqual([
        {
          outcome: 'succeeded',
          detail: expect.objectContaining({
            cause: 'location_mismatch',
            refusal: 'card_issued_in_india',
            amount: 10_000,
            evidence: {
              billing_country: PAYING,
              ip_country: 'US',
              card_country: 'IN',
              card_international: false,
              location: 'india',
              basis: 'card_india',
              mismatch: true,
            },
          }),
        },
      ]);
      // the operator's Payments... list shows it as refused, with the evidence; the console counts it
      const { op } = await signedInOperator(app, 'location');
      const detail = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
      expect(detail.status, detail.raw).toBe(200);
      expect(detail.body.payments).toEqual([
        expect.objectContaining({
          id: pay.id,
          status: 'refused',
          refundable_amount: 0,
          refunded_amount: 10_000,
          invoice_number: null,
          location: {
            billing_country: PAYING,
            ip_country: 'US',
            card_country: 'IN',
            card_international: false,
            decided: 'india',
            basis: 'card_india',
            mismatch: true,
          },
        }),
      ]);
      const funnel = await op.get('/v1/operator/funnel?days=30');
      expect(funnel.status, funnel.raw).toBe(200);
      expect(funnel.body.location_mismatches.refused).toBeGreaterThanOrEqual(1);
      expect(funnel.body.location_mismatches.total).toBeGreaterThanOrEqual(
        funnel.body.location_mismatches.refused,
      );

      // after switching to India the same card pays in rupees with GST; the notice is gone
      await billingIn(t, 'IN');
      const again = await checkout(t, IP_US);
      expect(again.status, again.raw).toBe(200);
      const paid = await paymentOf(t.tenantId);
      expect(paid).toMatchObject({
        status: 'paid',
        currency: 'INR',
        tax: 62_982,
        location: 'india',
        location_basis: 'card_india',
        location_mismatch: false,
      });
      const after = (await t.admin.get('/v1/plan')).body;
      expect(after.plan.key).toBe('starter');
      expect(after.location_refusal).toBeNull();
    });

    it('not INR, no card country, the address in India: refused (located in India)', async () => {
      const t = await freeOrg('loc-ip-in');
      await billingIn(t, PAYING);
      const res = await checkout(t, IP_INDIA);
      expect([res.status, res.body.code, res.body.reason]).toEqual([
        409,
        'payment-location-mismatch',
        'located_in_india',
      ]);
      expect(await paymentOf(t.tenantId)).toMatchObject({
        status: 'failed',
        refunded: 10_000,
        ip_country: 'IN',
        card_country: null,
        location: 'india',
        location_basis: 'billing_or_ip_india',
        location_mismatch: true,
        subscription: 'abandoned',
      });
      expect((await t.admin.get('/v1/plan')).body.location_refusal).toMatchObject({
        reason: 'located_in_india',
      });
    });

    // --------------------------------------------------------------------------------- exports and INR

    it('not INR with a foreign card: an export without GST, the evidence on the invoice', async () => {
      const t = await freeOrg('loc-card-abroad');
      await billingIn(t, PAYING);
      fakeProviderControl.international = true;
      fakeProviderControl.cardCountry = 'US';
      // the address in India does not matter when the card says abroad
      const res = await checkout(t, IP_INDIA);
      expect(res.status, res.raw).toBe(200);
      const pay = await paymentOf(t.tenantId);
      expect(pay).toMatchObject({
        status: 'paid',
        tax: 0,
        card_country: 'US',
        location: 'abroad',
        location_basis: 'card_abroad',
        location_mismatch: false,
        subscription: 'active',
      });
      expect(await invoicesOf(pay.id)).toEqual([
        {
          kind: 'invoice',
          supply_type: 'export',
          total: 10_000,
          location_evidence: {
            billing_country: PAYING,
            ip_country: 'IN',
            card_country: 'US',
            card_international: true,
            location: 'abroad',
            basis: 'card_abroad',
            mismatch: false,
          },
        },
      ]);
    });

    it('not INR, no card country, billing and address outside India: an export (as before)', async () => {
      const t = await freeOrg('loc-unknown-abroad');
      await billingIn(t, PAYING);
      const res = await checkout(t, IP_US);
      expect(res.status, res.raw).toBe(200);
      expect(await paymentOf(t.tenantId)).toMatchObject({
        status: 'paid',
        tax: 0,
        location: 'abroad',
        location_basis: 'billing_and_ip',
        location_mismatch: false,
      });
    });

    it('INR with an Indian card pays GST (CGST + SGST in the supplier state)', async () => {
      const t = await freeOrg('loc-inr-in');
      await billingIn(t, 'IN');
      fakeProviderControl.international = false;
      const res = await checkout(t, IP_INDIA);
      expect(res.status, res.raw).toBe(200);
      const pay = await paymentOf(t.tenantId);
      expect(pay).toMatchObject({
        status: 'paid',
        currency: 'INR',
        tax: 62_982,
        refunded: 0,
        billing_country: 'IN',
        ip_country: 'IN',
        card_country: 'IN',
        location: 'india',
        location_basis: 'card_india',
        location_mismatch: false,
      });
      const [inv] = await invoicesOf(pay.id);
      expect(inv).toMatchObject({ kind: 'invoice', supply_type: 'intra_state' });
    });

    it('INR with a foreign card: the GST is refunded with a credit note (as in 0.8.1); a billing country of India is noted', async () => {
      const t = await freeOrg('loc-inr-abroad');
      await billingIn(t, 'IN');
      fakeProviderControl.international = true;
      const res = await checkout(t, IP_INDIA);
      expect(res.status, res.raw).toBe(200);
      const pay = await paymentOf(t.tenantId);
      expect(pay).toMatchObject({
        status: 'paid',
        tax: 0,
        refunded: 62_982,
        location: 'abroad',
        location_basis: 'card_abroad',
        location_mismatch: true,
      });
      expect((await invoicesOf(pay.id)).map((i) => [i.kind, i.supply_type])).toEqual([
        ['invoice', 'export'],
        ['credit_note', 'export'],
      ]);
    });

    it('UPI AutoPay is Indian: India, GST', async () => {
      const t = await freeOrg('loc-upi');
      await billingIn(t, 'IN');
      // what the test set for a card does not matter: UPI is always reported Indian
      fakeProviderControl.international = true;
      const res = await checkout(t, null, { method: 'upi' });
      expect(res.status, res.raw).toBe(200);
      expect(await paymentOf(t.tenantId)).toMatchObject({
        status: 'paid',
        tax: 62_982,
        card_country: 'IN',
        location: 'india',
        location_basis: 'card_india',
      });
    });

    it('INR, no card country, billing abroad and the address in India: India (GST), the disagreement noted', async () => {
      const t = await freeOrg('loc-inr-unknown');
      // a country without its own priced currency pays in INR (the fallback)
      await billingIn(t, ROUTING_COUNTRY.planCurrencyFallback);
      const res = await checkout(t, IP_INDIA);
      expect(res.status, res.raw).toBe(200);
      expect(await paymentOf(t.tenantId)).toMatchObject({
        status: 'paid',
        currency: 'INR',
        tax: 62_982,
        location: 'india',
        location_basis: 'inr_unreported',
        location_mismatch: true,
      });
    });

    // ------------------------------------------------------------------------------------------- renewals

    it('renewal: a saved Indian card is never charged in another currency; the customer is asked to switch', async () => {
      const t = await freeOrg('loc-renewal');
      await billingIn(t, PAYING);
      const res = await checkout(t, IP_US);
      expect(res.status, res.raw).toBe(200);
      const sub = (
        await ownerSql(
          `select id::text as id, mandate_id::text as mandate_id, current_period_end from identity.plan_subscription
          where tenant_id = $1 and status = 'active'`,
          [t.tenantId],
        )
      ).rows[0];
      // a subscription of 0.8.2 whose saved card the provider reported as Indian
      await ownerSql(`update identity.payment_mandate set international = false where id = $1`, [
        sub.mandate_id,
      ]);
      expect((await t.admin.get('/v1/plan')).body.subscription.location_action).toBe(
        'card_issued_in_india',
      );
      const charges = fakeProviderControl.charges.length;
      const mails = sent.length;
      await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
        only: [sub.id],
      });
      // no silent charge: an approval is asked, with why
      expect(fakeProviderControl.charges.length).toBe(charges);
      const renewal = (
        await ownerSql(
          `select status, billing_country from identity.billing_payment where subscription_id = $1 and kind = 'renewal'`,
          [sub.id],
        )
      ).rows;
      expect(renewal).toEqual([{ status: 'requires_approval', billing_country: PAYING }]);
      const view = (await t.admin.get('/v1/plan')).body.subscription;
      expect(view).toMatchObject({
        status: 'pending_approval',
        approval_required: true,
        location_action: 'card_issued_in_india',
      });
      const mail = sent.slice(mails).find((m) => m.subject?.includes('Approve your renewal'));
      expect(mail?.text).toContain('Your saved card was issued in India');

      // approving with the same Indian card is refused and refunded; nothing changes
      fakeProviderControl.international = false;
      const refused = await t.admin.post(
        '/v1/plan/subscription/approve-renewal',
        {},
        { headers: { 'x-forwarded-for': IP_US } },
      );
      expect([refused.status, refused.body.code, refused.body.reason]).toEqual([
        409,
        'payment-location-mismatch',
        'card_issued_in_india',
      ]);
      const after = (
        await ownerSql(
          `select status, refunded_amount::int as refunded, location_mismatch from identity.billing_payment
          where subscription_id = $1 and kind = 'renewal' order by created_at`,
          [sub.id],
        )
      ).rows;
      expect(after).toEqual([{ status: 'failed', refunded: 10_000, location_mismatch: true }]);
      const noInvoice = await ownerSql(
        `select count(*)::int as n from identity.billing_invoice i join identity.billing_payment p on p.id = i.payment_id
        where p.subscription_id = $1 and p.kind = 'renewal'`,
        [sub.id],
      );
      expect(noInvoice.rows[0].n).toBe(0);
      expect((await t.admin.get('/v1/plan')).body.subscription.status).toBe('pending_approval');

      // approving with a card issued outside India pays the renewal (an export) and renews
      fakeProviderControl.international = true;
      const approved = await t.admin.post(
        '/v1/plan/subscription/approve-renewal',
        {},
        { headers: { 'x-forwarded-for': IP_US } },
      );
      expect(approved.status, approved.raw).toBe(200);
      const final = (await t.admin.get('/v1/plan')).body.subscription;
      expect(final).toMatchObject({ status: 'active', location_action: null });
    });
  },
);
