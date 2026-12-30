import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingEngine, fakeProviderControl } from '../../src/billing/index.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { runOrganisationLifecycle } from '../../src/organisation-lifecycle/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { purgeTenant, RetentionRefusedError } from '../../src/retention/index.js';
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
 *    debit that was asked for but whose answer was lost is never asked twice.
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
                requested_at, period_start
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
      expect(
        (await ownerSql(`select 1 from identity.plan_subscription where id = $1`, [sub.id])).rows,
      ).toHaveLength(0);
    });
  },
);
