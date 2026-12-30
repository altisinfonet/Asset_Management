import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BillingEngine,
  fakeProviderControl,
  settleFakePayment,
  UnfinishedSignupsSweep,
} from '../../src/billing/index.js';
import { BILLING_DOCUMENTS_OWNER } from '../../src/billing/invoices.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { runOrganisationLifecycle } from '../../src/organisation-lifecycle/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import {
  purgeExpiredBillingRecords,
  purgeTenant,
  RetentionRefusedError,
} from '../../src/retention/index.js';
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
  testPorts,
  withClient,
} from '../auth/support.js';
import { type OperatorClient, ROUTING_COUNTRY, signedInOperator } from './support.js';

const HOUR = 3_600_000;
/** The built-in fake's country (no console provider routes it). */
const COUNTRY = ROUTING_COUNTRY.recovery;

/**
 * The deep audit of 2026-12-30 (AUDIT B.159): work of the payments engine that was lost when a step failed or the
 * process stopped half way is picked up again by the hourly renewals job, against the real database (direct and
 * through PgBouncer) with the built-in fake provider:
 *  - H1: Cancel organisation cancels its card subscription at the period end (Undo cancel does not restart it); a
 *    suspended organisation is never charged; the purge refuses while a subscription is live, and the scheduler's
 *    purge ends it at the provider first;
 *  - H2: a renewal that threw once is tried again an hour later; a claim lost by a stopped process is due again; a
 *    debit that was asked for but whose answer was lost is never asked twice;
 *  - H4: an automatic refund is owed in the payment's own transaction and sent by the job when the process stopped
 *    right after the commit;
 *  - M1: an unfinished sign-up whose sweep stopped after its claim is finished and refunded (through billing_refund);
 *  - M9: an invoice whose mail failed (its PDF stored) is mailed by the job's catch-up;
 *  - B.163 (ED-112): the purge keeps the payments, refunds and invoices without the payer's personal data, never
 *    charged again, and the retention deletes them (PDFs too) once 8 financial years have passed.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl || !env.retentionUrl)(
  `billing recovery (AUDIT B.159; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let retention: TenancyService;
    let engine: BillingEngine;
    let op: OperatorClient;
    const sent: OutgoingMail[] = [];
    /** The mail server refuses everything while true (M9). */
    let mailDown = false;

    beforeAll(async () => {
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        BILLING_SUPPLIER_STATE_CODE: '19',
        BILLING_DEFAULT_COUNTRY: COUNTRY,
        ENTITLEMENTS_CACHE_SECONDS: '0',
      }));
      tenancy = newTenancy();
      retention = newTenancy(env.retentionUrl!, 2);
      engine = app.get(BillingEngine);
      const transport = app.get<MailTransport>(MAIL_TRANSPORT);
      vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
        if (mailDown) throw new Error('the mail server is down');
        sent.push(mail);
        return { messageId: `m-${sent.length}` };
      });
      ({ op } = await signedInOperator(app, 'recovery'));
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      await app?.close();
      await tenancy?.onModuleDestroy();
      await retention?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    beforeEach(() => {
      fakeProviderControl.charge = 'paid';
      fakeProviderControl.refund = 'processed';
      fakeProviderControl.connection = 'ok';
      fakeProviderControl.checkout = 'paid';
      fakeProviderControl.international = null;
      fakeProviderControl.chargeCancel = 'cancelled';
    });

    // ------------------------------------------------------------------------------------- helpers

    const freeOrg = (label: string): Promise<TenantFixture> =>
      createTenant(app, tenancy, label, { plan: 'free' });

    async function onPlan(t: TenantFixture, plan: 'starter' | 'pro' = 'starter') {
      const res = await t.admin.post('/v1/plan/checkout', { plan, interval: 'monthly' });
      expect(res.status, res.raw).toBe(200);
      return res.body;
    }

    const subscriptionOf = async (tenantId: string) =>
      (
        await ownerSql(
          `select id::text as id, reference, status, current_period_start, current_period_end, next_charge_at,
                cancel_at_period_end, mandate_id::text as mandate_id
           from identity.plan_subscription where tenant_id = $1 order by created_at desc limit 1`,
          [tenantId],
        )
      ).rows[0];

    const paymentsOf = async (subId: string) =>
      (
        await ownerSql(
          `select id::text as id, kind, status, amount_total::int as total, refunded_amount::int as refunded,
                requested_at, period_start, provider_payment_id
           from identity.billing_payment where subscription_id = $1 order by created_at`,
          [subId],
        )
      ).rows;

    // ---------------------------------------------------------------------- H2: renewals never lost

    it('H2: a renewal that threw is tried again an hour later and charged', async () => {
      const t = await freeOrg('rc-renew-throw');
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      const at = new Date(sub.current_period_end.getTime() - 47 * HOUR);
      fakeProviderControl.charges.length = 0;
      const blip = vi
        .spyOn(engine.prices, 'renewalPrice')
        .mockRejectedValueOnce(new Error('connection terminated unexpectedly'));
      let r = await engine.runRenewals(at, { only: [sub.id] });
      blip.mockRestore();
      expect(r.charged).toBe(0);
      // the claim is given back: due again an hour later
      expect((await subscriptionOf(t.tenantId)).next_charge_at?.getTime()).toBe(
        at.getTime() + HOUR,
      );
      r = await engine.runRenewals(new Date(at.getTime() + HOUR + 60_000), { only: [sub.id] });
      expect(r.charged).toBe(1);
      expect(fakeProviderControl.charges).toHaveLength(1);
      const renewed = await subscriptionOf(t.tenantId);
      expect(renewed.current_period_start.getTime()).toBe(sub.current_period_end.getTime());
    });

    it('H2: a claim lost by a stopped process is due again; a debit asked for but not recorded is never asked twice', async () => {
      const t = await freeOrg('rc-renew-lost');
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      const at = new Date(sub.current_period_end.getTime() - 47 * HOUR);
      // the process stopped right after the claim (next_charge_at cleared, nothing else), more than an hour ago
      await ownerSql(
        `update identity.plan_subscription set next_charge_at = null, updated_at = now() - interval '2 hours'
        where id = $1`,
        [sub.id],
      );
      fakeProviderControl.charges.length = 0;
      const r = await engine.runRenewals(at, { only: [sub.id] });
      expect(r.charged).toBe(1);
      expect(fakeProviderControl.charges).toHaveLength(1);

      // the next period: the process stopped after the debit was asked for (the payment still `created`)
      const t2 = await freeOrg('rc-renew-asked');
      await onPlan(t2);
      const sub2 = await subscriptionOf(t2.tenantId);
      const at2 = new Date(sub2.current_period_end.getTime() - 47 * HOUR);
      await ownerSql(
        `insert into identity.billing_payment
         (id, subscription_id, tenant_id, provider_id, provider_kind, kind, attempt, period_start, period_end, currency,
          amount_taxable, amount_tax, amount_total, status, charge_at, requested_at)
       select gen_random_uuid(), s.id, s.tenant_id, s.provider_id, s.provider_kind, 'renewal', 1, s.current_period_end,
              s.current_period_end + interval '1 month', s.currency, 349900, 62982, 412882, 'created',
              s.current_period_end, $2
         from identity.plan_subscription s where s.id = $1`,
        [sub2.id, new Date(at2.getTime() - 2 * HOUR)],
      );
      await ownerSql(
        `update identity.plan_subscription set next_charge_at = null, updated_at = now() - interval '2 hours'
        where id = $1`,
        [sub2.id],
      );
      fakeProviderControl.charges.length = 0;
      await engine.runRenewals(at2, { only: [sub2.id] });
      // not asked again: kept pending (polled; the provider's webhook settles it)
      expect(fakeProviderControl.charges).toHaveLength(0);
      const pays = (await paymentsOf(sub2.id)).filter((p) => p.kind === 'renewal');
      expect(pays.map((p) => p.status)).toEqual(['pending']);
    });

    // ------------------------------------------------- H1: cancelled and suspended organisations

    it('H1: Cancel organisation cancels the card subscription at the period end; nothing is charged; Undo cancel keeps it so', async () => {
      const t = await freeOrg('rc-org-cancel');
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      const res = await op.post(`/v1/operator/organisations/${t.tenantId}/cancel`, {
        reason: 'Customer closed the account',
      });
      expect(res.status, res.raw).toBe(200);
      const after = await subscriptionOf(t.tenantId);
      expect(after).toMatchObject({
        status: 'active',
        cancel_at_period_end: true,
        next_charge_at: null,
      });
      const audit = await ownerSql(
        `select subject, detail->>'cause' as cause from identity.operator_audit
        where tenant_id = $1 and action = 'operator.organisation.plan_payment' and detail->>'change' = 'cancel_requested'`,
        [t.tenantId],
      );
      expect(audit.rows).toEqual([{ subject: 'operator', cause: 'organisation_cancelled' }]);
      fakeProviderControl.charges.length = 0;
      await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
        only: [sub.id],
      });
      expect(fakeProviderControl.charges).toHaveLength(0);
      // Undo cancel: the organisation is back; its subscription stays cancelled at the period end
      const undone = await op.post(`/v1/operator/organisations/${t.tenantId}/undo-cancel`);
      expect(undone.status, undone.raw).toBe(200);
      expect((await subscriptionOf(t.tenantId)).cancel_at_period_end).toBe(true);
      expect((await t.admin.get('/v1/plan')).body.subscription).toMatchObject({
        cancel_at_period_end: true,
        renews_on: null,
      });
    });

    it('H1: a suspended organisation is never charged; reactivated, its renewal is charged', async () => {
      const t = await freeOrg('rc-org-suspend');
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      expect((await op.post(`/v1/operator/organisations/${t.tenantId}/suspend`)).status).toBe(200);
      const at = new Date(sub.current_period_end.getTime() - 47 * HOUR);
      fakeProviderControl.charges.length = 0;
      let r = await engine.runRenewals(at, { only: [sub.id] });
      expect(r.charged).toBe(0);
      expect(fakeProviderControl.charges).toHaveLength(0);
      // the renewal waits (not claimed)
      expect((await subscriptionOf(t.tenantId)).next_charge_at).not.toBeNull();
      expect((await op.post(`/v1/operator/organisations/${t.tenantId}/reactivate`)).status).toBe(
        200,
      );
      r = await engine.runRenewals(new Date(at.getTime() + HOUR), { only: [sub.id] });
      expect(r.charged).toBe(1);
      expect(fakeProviderControl.charges).toHaveLength(1);
    });

    it('H1: the purge refuses while a card subscription is live; the scheduler ends it at the provider first, then purges', async () => {
      const t = await freeOrg('rc-org-purge');
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      expect((await op.post(`/v1/operator/organisations/${t.tenantId}/suspend`)).status).toBe(200);
      const storage = new FakeStorageAdapter();
      await expect(
        purgeTenant(
          { retention, storage },
          { slug: t.slug, confirm: t.slug, actor: { subject: 'cli' } },
        ),
      ).rejects.toThrow(RetentionRefusedError);
      // cancelled, the window and the last notice passed
      expect(
        (await op.post(`/v1/operator/organisations/${t.tenantId}/cancel`, { reason: 'closed' }))
          .status,
      ).toBe(200);
      await ownerSql(
        `update identity.tenant_lifecycle set cancelled_at = now() - interval '40 days', purge_after = now() - interval '1 day',
              purge_notice_at = now() - interval '8 days' where tenant_id = $1`,
        [t.tenantId],
      );
      const job = (endBilling?: (id: string) => Promise<void>) =>
        runOrganisationLifecycle({
          retention,
          storage,
          noticeDays: 7,
          notify: async () => ({ recipients: 0, sent: 0 }),
          ...(endBilling ? { endBilling } : {}),
        });
      // without ending it first: refused, nothing deleted (the next run tries again)
      const refused = await job();
      expect(refused.failed.find((f) => f.slug === t.slug)?.error).toMatch(/card subscription/);
      expect((await subscriptionOf(t.tenantId))?.id).toBe(sub.id);
      // the scheduler's job ends it at the provider first
      const tokens = fakeProviderControl.cancelledMandates.length;
      const done = await job((id) => engine.endForPurge(id));
      expect(done.purged).toContain(t.slug);
      expect(fakeProviderControl.cancelledMandates.length).toBe(tokens + 1);
      // AUDIT B.163 (ED-112): the subscription is kept with the payments (8 years), ended and without its mandate
      expect(
        (
          await ownerSql(
            `select status, next_charge_at, mandate_id from identity.plan_subscription where id = $1`,
            [sub.id],
          )
        ).rows,
      ).toEqual([{ status: 'cancelled', next_charge_at: null, mandate_id: null }]);
      expect(
        (
          await ownerSql(`select 1 from identity.payment_mandate where subscription_id = $1`, [
            sub.id,
          ])
        ).rows,
      ).toHaveLength(0);
    });

    // ------------------------------------------- B.163: payment records kept 8 years after the purge

    it('B.163: the purge keeps the payments, refunds and invoices without personal data, never charged again; the retention deletes them after 8 financial years', async () => {
      const t = await freeOrg('rc-keep-payments');
      const details = await t.admin.put('/v1/plan/billing-details', {
        legal_name: `${t.name} Trust`,
        address_line1: '12 Park Street',
        city: 'Kolkata',
        postal_code: '700016',
        state_code: null,
        country: COUNTRY,
        email: `accounts-${t.tenantId.slice(-8)}@example.org`,
        phone: '+919876543210',
      });
      expect(details.status, details.raw).toBe(200);
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      // what the checkout recorded about the payer (in-app: "in_app:<address>")
      await ownerSql(
        `update identity.plan_subscription set customer_phone = '+919876543210' where id = $1`,
        [sub.id],
      );
      const payer = (
        await ownerSql(
          `select customer_name, customer_email, created_by from identity.plan_subscription where id = $1`,
          [sub.id],
        )
      ).rows[0];
      expect(payer.customer_email).toContain('@');
      const [payment] = await paymentsOf(sub.id);
      expect(payment.status).toBe('paid');
      const refund = await engine.refunds.refund({
        tenantId: t.tenantId,
        paymentId: payment.id,
        amount: 1000,
        reason: 'Goodwill.',
        idempotencyKey: `keep-${payment.id.replace(/-/g, '')}`,
        requestedBy: 'operator@operators.example',
      });
      expect(refund.refund.status).toBe('processed');
      // the console writes its billing record (the service call above does not)
      await ownerSql(
        `insert into identity.operator_audit (id, action, outcome, subject, tenant_id, detail)
         values ($1, 'operator.billing.payment_refunded', 'succeeded', 'operator@operators.example', $2, $3::jsonb)`,
        [uuidv7(), t.tenantId, JSON.stringify({ payment_id: payment.id })],
      );
      const invoices = async () =>
        (
          await ownerSql(
            `select id::text as id, kind, number, pdf_key from identity.billing_invoice where payment_id = $1
              order by kind desc`,
            [payment.id],
          )
        ).rows;
      const issued = await invoices();
      expect(issued.map((i) => i.kind)).toEqual(['invoice', 'credit_note']);
      const before = (
        await ownerSql(
          `select amount_taxable, amount_tax, amount_total, currency, status, provider_kind, provider_payment_id,
                  paid_at, refunded_amount
             from identity.billing_payment where id = $1`,
          [payment.id],
        )
      ).rows[0];

      // an earlier subscription of the organisation, paid and partly refunded, with its invoice, credit note and PDFs:
      // written in a series of its own (1998-99), because the retention below deletes it and the current series must
      // stay whole for the other suites (no gap in an invoice series)
      const old = {
        sub: uuidv7(),
        pay: uuidv7(),
        inv: uuidv7(),
        cn: uuidv7(),
        refund: uuidv7(),
      };
      const mark = old.sub.replace(/-/g, '');
      const oldPdfs = [old.inv, old.cn].map(
        (id) => `tenants/${BILLING_DOCUMENTS_OWNER}/1999/${id}.pdf`,
      );
      for (const key of oldPdfs) {
        await testPorts.storage.write(key, Buffer.from('%PDF-1.4'), {
          contentType: 'application/pdf',
        });
      }
      await ownerSql(
        `insert into identity.plan_subscription
           (id, reference, tenant_id, created_by, customer_name, customer_email, customer_phone, plan_key,
            billing_interval, currency, price, provider_kind, status, current_period_start, current_period_end, ended_at)
         values ($1, $2, $3, $4, 'Old Payer', $5, '+919876543210', 'starter', 'monthly', 'INR', 349900, 'fake',
                 'cancelled', now() - interval '1 month', now(), now())`,
        [
          old.sub,
          `sub_${mark}`,
          t.tenantId,
          `in_app:old-${mark}@example.org`,
          `old-${mark}@example.org`,
        ],
      );
      await ownerSql(
        `insert into identity.billing_payment
           (id, subscription_id, tenant_id, provider_kind, kind, currency, amount_taxable, amount_tax, amount_total,
            status, provider_payment_id, paid_at, refunded_amount, refunded_at)
         values ($1, $2, $3, 'fake', 'first', 'INR', 349900, 62982, 412882, 'paid', $4, now(), 1000, now())`,
        [old.pay, old.sub, t.tenantId, `fakepay_old${mark}`],
      );
      for (const [id, kind, number, original, key] of [
        [old.inv, 'invoice', `OLD/${mark}`, null, oldPdfs[0]],
        [old.cn, 'credit_note', `OLDCN/${mark}`, old.inv, oldPdfs[1]],
      ] as const) {
        await ownerSql(
          `insert into identity.billing_invoice
             (id, kind, number, financial_year, sequence, tenant_id, subscription_id, payment_id, original_invoice_id,
              issued_on, supplier, customer, place_of_supply, supply_type, sac, description, currency, amount_taxable,
              cgst, sgst, igst, amount_total, tax_rate_bp, pdf_key)
           values ($1, $2, $3, '1998-99',
                   (select coalesce(max(sequence), 0) + 1 from identity.billing_invoice
                     where kind = $2 and financial_year = '1998-99'),
                   $4, $5, $6, $7, current_date, '{}', '{"legal_name": "Old Payer Trust"}', 'West Bengal (19)',
                   'intra_state', '998314', 'old', 'INR', $8, $9, $9, 0, $10, 1800, $11)`,
          [
            id,
            kind,
            number,
            t.tenantId,
            old.sub,
            old.pay,
            original,
            kind === 'invoice' ? 349900 : 847,
            kind === 'invoice' ? 31491 : 76,
            kind === 'invoice' ? 412882 : 999,
            key,
          ],
        );
      }
      await ownerSql(
        `insert into identity.billing_refund
           (id, payment_id, tenant_id, provider_kind, currency, amount, reason, status, provider_refund_id,
            credit_note_id, idempotency_key, requested_by, processed_at)
         values ($1, $2, $3, 'fake', 'INR', 1000, 'Goodwill.', 'processed', $4, $5, $6, 'system', now())`,
        [old.refund, old.pay, t.tenantId, `fakerf_old${mark}`, old.cn, `old-${mark}`],
      );

      // cancelled, the window and the last notice passed, purged by the scheduler
      expect((await op.post(`/v1/operator/organisations/${t.tenantId}/suspend`)).status).toBe(200);
      expect(
        (await op.post(`/v1/operator/organisations/${t.tenantId}/cancel`, { reason: 'closed' }))
          .status,
      ).toBe(200);
      await ownerSql(
        `update identity.tenant_lifecycle set cancelled_at = now() - interval '40 days', purge_after = now() - interval '1 day',
              purge_notice_at = now() - interval '8 days' where tenant_id = $1`,
        [t.tenantId],
      );
      const done = await runOrganisationLifecycle({
        retention,
        storage: new FakeStorageAdapter(),
        noticeDays: 7,
        notify: async () => ({ recipients: 0, sent: 0 }),
        endBilling: (id) => engine.endForPurge(id),
      });
      expect(done.purged).toContain(t.slug);
      expect(
        (
          await ownerSql(`select 1 from identity.tenant_directory where tenant_id = $1`, [
            t.tenantId,
          ])
        ).rows,
      ).toHaveLength(0);

      // kept: the payment as it was, its refund, the invoice and the credit note
      expect(
        (
          await ownerSql(
            `select amount_taxable, amount_tax, amount_total, currency, status, provider_kind, provider_payment_id,
                    paid_at, refunded_amount
               from identity.billing_payment where id = $1`,
            [payment.id],
          )
        ).rows,
      ).toEqual([before]);
      expect(
        (
          await ownerSql(
            `select amount, status, provider_refund_id is not null as at_provider, credit_note_id::text as cn
               from identity.billing_refund where payment_id = $1`,
            [payment.id],
          )
        ).rows,
      ).toEqual([{ amount: '1000', status: 'processed', at_provider: true, cn: issued[1].id }]);
      expect((await invoices()).map((i) => i.number)).toEqual(issued.map((i) => i.number));
      // without the payer's personal data; ended, nothing left to charge with
      const kept = (
        await ownerSql(
          `select customer_name, customer_email, customer_phone, created_by, status, mandate_id, next_charge_at,
                  plan_key, price, currency, reference
             from identity.plan_subscription where id = $1`,
          [sub.id],
        )
      ).rows[0];
      expect(kept).toMatchObject({
        customer_name: null,
        customer_email: null,
        customer_phone: null,
        status: 'cancelled',
        mandate_id: null,
        next_charge_at: null,
        reference: sub.reference,
      });
      expect(kept.created_by).not.toContain('@');
      expect(kept.created_by).toBe('administrator');
      expect(
        (
          await ownerSql(
            `select customer_name, customer_email, customer_phone, created_by from identity.plan_subscription
              where id = $1`,
            [old.sub],
          )
        ).rows,
      ).toEqual([
        { customer_name: null, customer_email: null, customer_phone: null, created_by: 'in_app' },
      ]);
      for (const table of ['payment_mandate', 'billing_profile', 'price_notice', 'tenant_plan']) {
        expect(
          (await ownerSql(`select 1 from identity.${table} where tenant_id = $1`, [t.tenantId]))
            .rows,
          table,
        ).toHaveLength(0);
      }
      // never charged again, whatever the date
      fakeProviderControl.charges.length = 0;
      const later = new Date(sub.current_period_end.getTime() + 400 * 24 * HOUR);
      const r = await engine.runRenewals(later, { only: [sub.id] });
      expect(r.charged).toBe(0);
      expect(fakeProviderControl.charges).toHaveLength(0);
      // a new organisation never sees them (its own id; ids are never reused)
      const next = await freeOrg('rc-keep-payments-next');
      expect(next.tenantId).not.toBe(t.tenantId);
      const plan = await next.admin.get('/v1/plan');
      expect(plan.status, plan.raw).toBe(200);
      expect(JSON.stringify(plan.body)).not.toContain(sub.reference);

      // the retention: the earlier group 7 years old is still kept; 9 financial years old it is deleted, PDFs too, and
      // its subscription with it; the recent payment and its subscription stay
      const age = async (interval: string) => {
        await ownerSql(
          `update identity.billing_payment
              set created_at = created_at - $2::interval, paid_at = paid_at - $2::interval,
                  refunded_at = refunded_at - $2::interval
            where id = $1`,
          [old.pay, interval],
        );
        await ownerSql(
          `update identity.billing_refund
              set created_at = created_at - $2::interval, processed_at = processed_at - $2::interval
            where payment_id = $1`,
          [old.pay, interval],
        );
        await ownerSql(
          `update identity.billing_invoice
              set created_at = created_at - $2::interval, issued_on = issued_on - $2::interval
            where payment_id = $1`,
          [old.pay, interval],
        );
        await ownerSql(
          `update identity.plan_subscription
              set created_at = created_at - $2::interval, ended_at = ended_at - $2::interval,
                  current_period_start = current_period_start - $2::interval,
                  current_period_end = current_period_end - $2::interval
            where id = $1`,
          [old.sub, interval],
        );
        await ownerSql(
          `update identity.operator_audit set at = at - $2::interval
            where tenant_id = $1 and action like 'operator.billing.%'`,
          [t.tenantId, interval],
        );
      };
      const sweep = () =>
        withClient(env.retentionUrl!, (c) =>
          purgeExpiredBillingRecords(c, testPorts.storage, { subject: 'scheduler' }, new Date(), {
            batchSize: 100,
          }),
        );
      const count = async (sql: string, id: string) => (await ownerSql(sql, [id])).rows.length;
      const left = async () => ({
        payments: await count(`select 1 from identity.billing_payment where id = $1`, old.pay),
        refunds: await count(
          `select 1 from identity.billing_refund where payment_id = $1`,
          old.pay,
        ),
        invoices: await count(
          `select 1 from identity.billing_invoice where payment_id = $1`,
          old.pay,
        ),
        subscriptions: await count(
          `select 1 from identity.plan_subscription where id = $1`,
          old.sub,
        ),
        audit: await count(
          `select 1 from identity.operator_audit where tenant_id = $1 and action like 'operator.billing.%'`,
          t.tenantId,
        ),
        recent: await count(`select 1 from identity.billing_payment where id = $1`, payment.id),
        recentInvoices: (await invoices()).length,
        recentSubscription: await count(
          `select 1 from identity.plan_subscription where id = $1`,
          sub.id,
        ),
      });
      const kept7 = { payments: 1, refunds: 1, invoices: 2, subscriptions: 1, audit: 1 };
      const recent = { recent: 1, recentInvoices: 2, recentSubscription: 1 };
      await age('7 years');
      await sweep();
      expect(await left()).toEqual({ ...kept7, ...recent });
      for (const key of oldPdfs) expect(await testPorts.storage.head(key)).not.toBeNull();
      await age('2 years 2 months');
      const out = await sweep();
      expect(await left()).toEqual({
        payments: 0,
        refunds: 0,
        invoices: 0,
        subscriptions: 0,
        audit: 0,
        ...recent,
      });
      for (const key of oldPdfs) expect(await testPorts.storage.head(key)).toBeNull();
      expect(out.deleted).toMatchObject({
        'identity.billing_payment': expect.any(Number),
        'identity.billing_refund': expect.any(Number),
        'identity.billing_invoice': expect.any(Number),
        'identity.plan_subscription': expect.any(Number),
      });
      expect(out.objects).toBeGreaterThanOrEqual(2);
      // on record (counts and the cutoff only)
      const audit = await ownerSql(
        `select detail->>'table' as t from identity.operator_audit
          where action = 'operator.retention.records_purged' and detail->>'table' like 'identity.%'
            and at > now() - interval '5 minutes'`,
      );
      expect(audit.rows.map((a) => a.t)).toEqual(
        expect.arrayContaining([
          'identity.billing_payment',
          'identity.billing_invoice',
          'identity.plan_subscription',
        ]),
      );
    });

    // --------------------------------------------------------------- H4, M1: refunds never lost

    it('H4: a refund owed when a payment is recorded is sent by the renewals job when the process stopped after the commit', async () => {
      const t = await freeOrg('rc-owed-refund');
      await onPlan(t);
      const sub = await subscriptionOf(t.tenantId);
      const end: Date = sub.current_period_end;
      // a renewal debit under way that can no longer be stopped, then the customer cancels
      fakeProviderControl.charge = 'pending';
      fakeProviderControl.chargeCancel = 'not_cancellable';
      await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
      const pending = (await paymentsOf(sub.id)).find((p) => p.status === 'pending')!;
      expect((await t.admin.post('/v1/plan/subscription/cancel')).status).toBe(200);
      settleFakePayment(pending.provider_payment_id, 'paid');
      const refunds = fakeProviderControl.refunds.length;
      // the poll records the payment; the process "stops" right after its commit (before the refund was asked)
      const stop = vi
        .spyOn(engine.invoices, 'finish')
        .mockRejectedValueOnce(new Error('the process stopped'));
      await engine.runRenewals(new Date(end.getTime() - 45 * HOUR), { only: [sub.id] });
      stop.mockRestore();
      // the job sent the owed refund: once, in full, with its credit note and the operator audit
      expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
      const pay = (await paymentsOf(sub.id)).find((p) => p.id === pending.id)!;
      expect(pay).toMatchObject({ status: 'paid', refunded: pay.total });
      const rows = await ownerSql(
        `select r.status, r.idempotency_key, c.kind as credit from identity.billing_refund r
           left join identity.billing_invoice c on c.id = r.credit_note_id where r.payment_id = $1`,
        [pending.id],
      );
      expect(rows.rows).toEqual([
        {
          status: 'processed',
          idempotency_key: `auto-cancelled-${pending.id}`,
          credit: 'credit_note',
        },
      ]);
      const audit = await ownerSql(
        `select outcome, detail->>'cause' as cause from identity.operator_audit
          where action = 'operator.billing.payment_refunded' and detail->>'payment_id' = $1`,
        [pending.id],
      );
      expect(audit.rows).toEqual([{ outcome: 'succeeded', cause: 'cancelled' }]);
      // never twice
      await engine.runRenewals(new Date(end.getTime() - 44 * HOUR), { only: [sub.id] });
      expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
    });

    it('M1: an unfinished sign-up whose sweep stopped after its claim is finished by the next run, refunded through billing_refund', async () => {
      const signupId = uuidv7();
      const email = `stuck-${signupId.slice(-8)}@example.org`;
      await ownerSql(
        `insert into identity.signup_request (id, email, display_name, organisation_name, password_hash, status,
                                             plan_key, expires_at, verified_at, created_at)
         values ($1, $2, 'Stu Ck', 'Never made', 'not-a-real-hash', 'pending', 'starter',
                 now() + interval '1 day', now() - interval '9 days', now() - interval '9 days')`,
        [signupId, email],
      );
      const started = await engine.startCheckout({
        owner: { kind: 'signup', signupId },
        plan: 'starter',
        interval: 'monthly',
        payer: { name: 'Stu Ck', email },
        customerName: 'Never made',
        createdBy: 'signup',
      });
      expect(started.status).toBe('paid');
      const subId = started.status === 'paid' ? started.subscription.id : '';
      // an earlier sweep claimed it two hours ago and stopped before anything else (refund_status still empty)
      await ownerSql(
        `update identity.plan_subscription
            set activated_at = now() - interval '8 days', abandoned_at = now() - interval '2 hours',
                status = 'abandoned', ended_at = now() - interval '2 hours'
          where id = $1`,
        [subId],
      );
      const refunds = fakeProviderControl.refunds.length;
      const out = await app.get(UnfinishedSignupsSweep).run(new Date(), { only: [subId] });
      expect(out).toEqual([
        expect.objectContaining({ refund: 'refunded', creditNoteId: expect.any(String) }),
      ]);
      expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
      // through the refunds table: a provider's later "refund failed" event finds it
      const rows = await ownerSql(
        `select r.status from identity.billing_refund r join identity.billing_payment p on p.id = r.payment_id
          where p.subscription_id = $1`,
        [subId],
      );
      expect(rows.rows).toEqual([{ status: 'processed' }]);
      const row = await ownerSql(
        `select refund_status from identity.plan_subscription where id = $1`,
        [subId],
      );
      expect(row.rows[0].refund_status).toBe('refunded');
      // a second run does nothing
      expect(await app.get(UnfinishedSignupsSweep).run(new Date(), { only: [subId] })).toEqual([]);
      expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
    });

    // -------------------------------------------------------------- M9: invoice mails tried again

    it('M9: an invoice whose mail failed after its PDF was stored is mailed by the catch-up, once', async () => {
      const t = await freeOrg('rc-invoice-mail');
      mailDown = true;
      try {
        await onPlan(t);
      } finally {
        mailDown = false;
      }
      const invoice = async () =>
        (
          await ownerSql(
            `select id::text as id, number, pdf_key, emailed_at from identity.billing_invoice
              where tenant_id = $1 and kind = 'invoice'`,
            [t.tenantId],
          )
        ).rows[0];
      const before = await invoice();
      expect(before.pdf_key).not.toBeNull();
      expect(before.emailed_at).toBeNull();
      // the next run, more than 5 minutes later
      await ownerSql(
        `update identity.billing_invoice set created_at = now() - interval '10 minutes' where id = $1`,
        [before.id],
      );
      const mailedNow = () => sent.filter((m) => m.subject.includes(before.number)).length;
      expect(mailedNow()).toBe(0);
      await engine.invoices.catchUp(1000);
      expect(mailedNow()).toBe(1);
      expect((await invoice()).emailed_at).not.toBeNull();
      await engine.invoices.catchUp(1000);
      expect(mailedNow()).toBe(1);
    });
  },
);
