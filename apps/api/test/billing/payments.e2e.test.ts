import 'reflect-metadata';
import { createHmac, randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BillingEngine,
  fakeProviderControl,
  ProviderRegistry,
  settleFakePayment,
  UnfinishedSignupsSweep,
} from '../../src/billing/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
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
  type OperatorClient,
  operatorCode,
  retireProvider,
  ROUTING_COUNTRY,
  signedInOperator,
  withRoutingLock,
} from './support.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** The suite's own "countries": the routing rules it adds match only its own checkouts (other suites run alongside). */
const COUNTRY = ROUTING_COUNTRY.payments;
const ROUTING = ROUTING_COUNTRY.paymentsRouting;

/**
 * The payments engine (ED-85, plan decision 36) with the FAKE provider, on the real database (direct and through
 * PgBouncer): the operator's providers (add with the authenticator code, keys encrypted and never answered, test,
 * enable, disable, remove refused while in use, every change audited), the routing rules, OUR subscriptions (checkout
 * -> mandate -> first payment -> GST invoice with CGST + SGST or IGST, numbers without gaps under concurrency),
 * renewals by the scheduler at the right time (idempotent, the clock injected), the approval above INR 15,000, failed
 * charges -> retries -> grace -> lapse, cancel at the period end, change of plan, refunds with a credit note, webhook
 * de-duplication per provider, tenant isolation and the operator-only routes. Razorpay itself: razorpay.e2e.test.ts.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`payments engine (ED-85; ${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let engine: BillingEngine;
  const sent: OutgoingMail[] = [];
  const ownProviders: string[] = [];

  beforeAll(async () => {
    ({ app } = await startApp({
      OPERATOR_DATABASE_URL: env.operatorUrl!,
      BILLING_PAYMENT_GRACE_DAYS: '7',
      BILLING_SUPPLIER_STATE_CODE: '19',
      BILLING_SUPPLIER_LEGAL_NAME: 'Example Supplier Private Limited',
      BILLING_DEFAULT_COUNTRY: COUNTRY,
      ENTITLEMENTS_CACHE_SECONDS: '0',
    }));
    tenancy = newTenancy();
    engine = app.get(BillingEngine);
    const transport = app.get<MailTransport>(MAIL_TRANSPORT);
    vi.spyOn(transport, 'deliver').mockImplementation(async (mail: OutgoingMail) => {
      sent.push(mail);
      return { messageId: `m-${sent.length}` };
    });
  });

  afterAll(async () => {
    // never leave an enabled provider of this suite behind (the routing of the other suites)
    for (const id of ownProviders) await retireProvider(id);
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
  });

  // ------------------------------------------------------------------------------------- helpers

  const freeOrg = (label: string): Promise<TenantFixture> =>
    createTenant(app, tenancy, label, { plan: 'free' });

  async function billingDetails(t: TenantFixture, state: string, country = 'IN') {
    const res = await t.admin.put('/v1/plan/billing-details', {
      legal_name: `${t.name} Trust`,
      address_line1: '12 Park Street',
      city: 'Kolkata',
      postal_code: '700016',
      state_code: country === 'IN' ? state : null,
      country,
      email: `accounts-${uniq()}@example.org`,
    });
    expect(res.status, res.raw).toBe(200);
    return res.body;
  }

  /** Starter or Pro through the built-in fake provider: paid at once. */
  async function onPlan(t: TenantFixture, plan: 'starter' | 'pro', interval = 'monthly') {
    const res = await t.admin.post('/v1/plan/checkout', { plan, interval });
    expect(res.status, res.raw).toBe(200);
    expect(res.body.plan.key).toBe(plan);
    return res.body;
  }

  const subscriptionOf = async (tenantId: string) =>
    (
      await ownerSql(
        `select s.id::text as id, s.reference, s.status, s.plan_key, s.current_period_start, s.current_period_end,
                s.next_charge_at, s.renewal_attempts, s.grace_ends_at, s.cancel_at_period_end, s.mandate_id::text as mandate_id,
                s.provider_id::text as provider_id, s.provider_kind
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
          where s.tenant_id = $1`,
        [tenantId],
      )
    ).rows[0];

  const invoicesOf = async (tenantId: string) =>
    (
      await ownerSql(
        `select id::text as id, kind, number, financial_year, sequence, supply_type, amount_taxable::int as taxable,
                cgst::int as cgst, sgst::int as sgst, igst::int as igst, amount_total::int as total, pdf_key, emailed_at,
                original_invoice_id::text as original
           from identity.billing_invoice where tenant_id = $1 order by created_at`,
        [tenantId],
      )
    ).rows;

  const planRow = async (tenantId: string) =>
    (
      await ownerSql(
        `select plan_key, payment, provider, provider_ref, contract_end::text as contract_end, grace_days
           from identity.tenant_plan where tenant_id = $1`,
        [tenantId],
      )
    ).rows[0];

  /** An operator signed in fresh (each authenticator code is accepted once). */
  const operator = () => signedInOperator(app, 'payments');

  async function addFakeProvider(
    op: OperatorClient,
    creds: Awaited<ReturnType<typeof operator>>['creds'],
    label: string,
  ) {
    const webhookSecret = randomBytes(16).toString('hex');
    const res = await op.post('/v1/operator/payment-providers', {
      kind: 'fake',
      label,
      secrets: { webhook_secret: webhookSecret },
      code: operatorCode(creds, 0),
    });
    expect(res.status, res.raw).toBe(201);
    ownProviders.push(res.body.id);
    return { provider: res.body, webhookSecret };
  }

  /** A routing rule of this suite (kept next to the other suites' rules; support.ts addRoute). */
  const ensureRoute = (providerId: string, extra: { currency?: string; country?: string } = {}) =>
    addRoute(providerId, { country: extra.country ?? COUNTRY, currency: extra.currency ?? null });

  async function webhook(
    providerId: string,
    secret: string,
    body: object,
    headers: Record<string, string> = {},
  ) {
    const raw = JSON.stringify(body);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/billing/webhooks/${providerId}`,
      payload: raw,
      headers: {
        'content-type': 'application/json',
        'x-fake-signature': createHmac('sha256', secret).update(raw).digest('hex'),
        'x-forwarded-for': '203.0.113.60',
        ...headers,
      },
    });
    observe('POST', `/v1/billing/webhooks/${providerId}`, res.statusCode);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
  }

  // ---------------------------------------------------------------------------- operator console

  it('providers: added with the authenticator code, keys encrypted and never answered, every change audited', async () => {
    const { op, creds } = await operator();
    const webhookSecret = randomBytes(16).toString('hex');
    // a wrong code, no code: refused (and the wrong one is in the operator audit log)
    const wrong = await op.post('/v1/operator/payment-providers', {
      kind: 'fake',
      label: 'Wrong code',
      secrets: { webhook_secret: webhookSecret },
      code: '000000',
    });
    expect([wrong.status, wrong.body.code]).toEqual([422, 'mfa-invalid-code']);
    const missing = await op.post('/v1/operator/payment-providers', {
      kind: 'fake',
      label: 'No code',
      secrets: { webhook_secret: webhookSecret },
    });
    expect(missing.status).toBe(422);
    // a kind not built yet
    const stripe = await op.post('/v1/operator/payment-providers', {
      kind: 'stripe',
      label: 'Stripe',
      key_id: 'pk_test_abcdefghij',
      secrets: { secret_key: randomBytes(12).toString('hex'), webhook_secret: webhookSecret },
      code: operatorCode(creds, 0),
    });
    expect([stripe.status, stripe.body.code]).toEqual([422, 'provider-not-available']);

    const added = await op.post('/v1/operator/payment-providers', {
      kind: 'fake',
      label: `Fake ${uniq()}`,
      secrets: { webhook_secret: webhookSecret },
      code: operatorCode(creds, 0),
    });
    expect(added.status, added.raw).toBe(201);
    ownProviders.push(added.body.id);
    expect(added.body).toMatchObject({
      kind: 'fake',
      status: 'disabled',
      mode: 'test',
      secrets: [{ name: 'webhook_secret', set: true, last4: webhookSecret.slice(-4) }],
      webhook_url: `http://web.test/v1/billing/webhooks/${added.body.id}`,
      last_test: null,
      usage: { subscriptions: 0, mandates: 0, pending_payments: 0 },
    });
    expect(added.raw).not.toContain(webhookSecret);
    // stored as ciphertext only
    const stored = await ownerSql(
      `select encode(secret_ciphertext, 'escape') as c, secret_hints::text as h from identity.payment_provider where id = $1`,
      [added.body.id],
    );
    expect(stored.rows[0].c).not.toContain(webhookSecret);
    expect(stored.rows[0].h).not.toContain(webhookSecret.slice(0, 12));
    const list = await op.get('/v1/operator/payment-providers');
    expect(list.status).toBe(200);
    expect(list.raw).not.toContain(webhookSecret);
    expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'razorpay')).toMatchObject({
      available: true,
      secrets: ['key_secret', 'webhook_secret'],
    });
    expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'stripe').available).toBe(
      false,
    );
    // PayU is built (ED-85 phase 2): the merchant key and the salt
    expect(list.body.kinds.find((k: { kind: string }) => k.kind === 'payu')).toMatchObject({
      available: true,
      key_id_label: 'Merchant key',
      secrets: ['salt'],
    });

    // enable needs a passing test
    const early = await op.post(`/v1/operator/payment-providers/${added.body.id}/enable`);
    expect(early.status).toBe(409);
    fakeProviderControl.connection = 'failed';
    const failedTest = await op.post(`/v1/operator/payment-providers/${added.body.id}/test`);
    expect(failedTest.body.last_test).toMatchObject({ ok: false });
    fakeProviderControl.connection = 'ok';
    const tested = await op.post(`/v1/operator/payment-providers/${added.body.id}/test`);
    expect(tested.body.last_test).toMatchObject({ ok: true, error: null });
    // a route of this suite's own country first, so the other suites never route to it
    await ensureRoute(added.body.id);
    const enabled = await op.post(`/v1/operator/payment-providers/${added.body.id}/enable`);
    expect([enabled.status, enabled.body.status]).toEqual([200, 'enabled']);

    // new keys need the code again (the next step) and clear the test; a label alone does not
    const relabel = await op.patch(`/v1/operator/payment-providers/${added.body.id}`, {
      label: 'Renamed fake',
    });
    expect([relabel.status, relabel.body.label]).toEqual([200, 'Renamed fake']);
    const newSecret = randomBytes(16).toString('hex');
    const noCode = await op.patch(`/v1/operator/payment-providers/${added.body.id}`, {
      secrets: { webhook_secret: newSecret },
    });
    expect([noCode.status, noCode.body.code]).toEqual([422, 'mfa-invalid-code']);
    const rekeyed = await op.patch(`/v1/operator/payment-providers/${added.body.id}`, {
      secrets: { webhook_secret: newSecret },
      code: operatorCode(creds, 1),
    });
    expect(rekeyed.status, rekeyed.raw).toBe(200);
    expect(rekeyed.body.secrets[0].last4).toBe(newSecret.slice(-4));
    expect(rekeyed.body.last_test).toBeNull();
    expect(rekeyed.raw).not.toContain(newSecret);

    const audit = await ownerSql(
      `select action, outcome, detail::text as detail from identity.operator_audit
        where operator_id = $1 and action like 'operator.billing.provider%' order by at`,
      [creds.id],
    );
    expect(audit.rows.map((r) => `${r.action}:${r.outcome}`)).toEqual([
      'operator.billing.provider_added:failed',
      'operator.billing.provider_added:succeeded',
      'operator.billing.provider_tested:failed',
      'operator.billing.provider_tested:succeeded',
      'operator.billing.provider_enabled:succeeded',
      'operator.billing.provider_updated:succeeded',
      'operator.billing.provider_keys_changed:failed',
      'operator.billing.provider_keys_changed:succeeded',
    ]);
    for (const r of audit.rows) {
      expect(r.detail).not.toContain(webhookSecret);
      expect(r.detail).not.toContain(newSecret);
    }
  });

  it('operator-only: no operator session is 401, a tenant administrator is never an operator, no CSRF is 403', async () => {
    const t = await freeOrg('pay-op-only');
    const anon = await new Client(app).get('/v1/operator/payment-providers');
    expect(anon.status).toBe(401);
    const tenant = await t.admin.get('/v1/operator/payment-providers');
    expect(tenant.status).toBe(401);
    const tenantPut = await t.admin.put('/v1/operator/payment-routing', { rules: [] });
    expect(tenantPut.status).toBe(401);
    const { op } = await operator();
    const csrf = op.csrf;
    op.csrf = undefined;
    const noCsrf = await op.put('/v1/operator/payment-routing', { rules: [] });
    expect(noCsrf.status).toBe(403);
    op.csrf = csrf;
  });

  it('routing: the first enabled provider whose currency and country match; a disabled one is skipped', async () => {
    const { op, creds } = await operator();
    const a = await addFakeProvider(op, creds, `Route A ${uniq()}`);
    const { op: op2, creds: creds2 } = await operator();
    const b = await addFakeProvider(op2, creds2, `Route B ${uniq()}`);
    for (const p of [a, b]) {
      await op.post(`/v1/operator/payment-providers/${p.provider.id}/test`);
    }
    // The API replaces the WHOLE list, the other suites' rules too: GET, then PUT them back with ours in front, and
    // finally PUT back what was read. Under the routing lock: a rule another suite added or removed in between was
    // lost or brought back (AUDIT B.102).
    await withRoutingLock(async () => {
      const before = await op.get('/v1/operator/payment-routing');
      expect(before.status).toBe(200);
      const kept = before.body.rules.map(
        (r: { provider_id: string; currency: string | null; country: string | null }) => ({
          provider_id: r.provider_id,
          currency: r.currency,
          country: r.country,
        }),
      );
      const put = await op.put('/v1/operator/payment-routing', {
        rules: [
          { provider_id: b.provider.id, currency: 'USD', country: ROUTING },
          { provider_id: a.provider.id, currency: 'INR', country: ROUTING },
          ...kept,
        ],
      });
      expect(put.status, put.raw).toBe(200);
      expect(put.body.rules.slice(0, 2)).toMatchObject([
        {
          position: 1,
          provider_id: b.provider.id,
          currency: 'USD',
          country: ROUTING,
          provider_status: 'disabled',
        },
        { position: 2, provider_id: a.provider.id, currency: 'INR', country: ROUTING },
      ]);
      const unknown = await op.put('/v1/operator/payment-routing', {
        rules: [{ provider_id: uuidv7() }, ...kept],
      });
      expect(unknown.status).toBe(422);
      for (const p of [a, b])
        await op.post(`/v1/operator/payment-providers/${p.provider.id}/enable`);
      const registry = app.get(ProviderRegistry);
      // 0.8.2: B accepts INR only (the default "Currencies accepted"): its USD rule offers nothing yet
      expect((await registry.route('USD', ROUTING))?.id ?? null).toBeNull();
      const accepts = await op.patch(`/v1/operator/payment-providers/${b.provider.id}`, {
        settings: { currencies: ['INR', 'USD'] },
      });
      expect(accepts.status, accepts.raw).toBe(200);
      expect((await registry.route('USD', ROUTING))?.id).toBe(b.provider.id);
      expect((await registry.route('INR', ROUTING))?.id).toBe(a.provider.id);
      // another country: the built-in fake (development and tests), never these
      expect(
        (await registry.route('INR', ROUTING_COUNTRY.paymentsUnrouted))?.id ?? null,
      ).toBeNull();
      // B disabled: USD in XQ falls through to no match (the built-in fake)
      await op.post(`/v1/operator/payment-providers/${b.provider.id}/disable`);
      expect((await registry.route('USD', ROUTING))?.id ?? null).toBeNull();
      // the change is audited with before and after
      const audit = await ownerSql(
        `select detail from identity.operator_audit where action = 'operator.billing.routing_updated' and operator_id = $1`,
        [creds.id],
      );
      expect(audit.rows).toHaveLength(1);
      // put the rules back as they were (with this suite's own), A disabled first: with no rule at all every enabled
      // provider is offered, and A must not take the other suites' checkouts
      await op.post(`/v1/operator/payment-providers/${a.provider.id}/disable`);
      const restored = await op.put('/v1/operator/payment-routing', { rules: kept });
      expect(restored.status, restored.raw).toBe(200);
    });
  });

  it('a checkout goes through the routed provider; remove is refused while it is in use (409 with the counts)', async () => {
    const { op, creds } = await operator();
    const p = await addFakeProvider(op, creds, `In use ${uniq()}`);
    await op.post(`/v1/operator/payment-providers/${p.provider.id}/test`);
    await ensureRoute(p.provider.id, { country: ROUTING_COUNTRY.paymentsInUse });
    await op.post(`/v1/operator/payment-providers/${p.provider.id}/enable`);
    const t = await freeOrg('pay-routed');
    // the organisation's billing details say its country: routed by it
    const det = await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'Routed Ltd',
      address_line1: '1 Way',
      city: 'Somewhere',
      country: ROUTING_COUNTRY.paymentsInUse,
    });
    expect(det.status, det.raw).toBe(200);
    await onPlan(t, 'starter');
    const sub = await subscriptionOf(t.tenantId);
    expect(sub).toMatchObject({
      provider_id: p.provider.id,
      provider_kind: 'fake',
      status: 'active',
    });
    // a billing address outside India proves nothing (GST rule of 2026-12-15): the fake reports an Indian card, so
    // GST is charged; no Indian state on record: IGST
    const [inv] = await invoicesOf(t.tenantId);
    expect(inv).toMatchObject({
      supply_type: 'inter_state',
      taxable: 349_900,
      cgst: 0,
      sgst: 0,
      igst: 62_982,
      total: 412_882,
    });
    // the operator's Plan dialog names the provider
    const plan = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
    expect(plan.body.subscription).toMatchObject({
      provider: 'fake',
      provider_id: p.provider.id,
      subscription_id: sub.reference,
      status: 'active',
      payment_method: 'Test card ending 4242',
    });
    const removed = await op.del(`/v1/operator/payment-providers/${p.provider.id}`);
    expect([removed.status, removed.body.code]).toEqual([409, 'provider-in-use']);
    expect(removed.body).toMatchObject({ subscriptions: 1, mandates: 1, pending_payments: 0 });
    // disabled: no new checkout; the subscription keeps its provider
    await op.post(`/v1/operator/payment-providers/${p.provider.id}/disable`);
    expect(
      (await app.get(ProviderRegistry).route('INR', ROUTING_COUNTRY.paymentsInUse))?.id ?? null,
    ).toBeNull();
    // an unused provider is removed (secrets erased), its rules too
    const { op: op2, creds: creds2 } = await operator();
    const spare = await addFakeProvider(op2, creds2, `Spare ${uniq()}`);
    await ensureRoute(spare.provider.id, { country: ROUTING_COUNTRY.paymentsSpare });
    const gone = await op2.del(`/v1/operator/payment-providers/${spare.provider.id}`);
    expect(gone.status).toBe(204);
    const row = await ownerSql(
      `select removed_at is not null as removed, secret_ciphertext is null as erased,
              (select count(*)::int from identity.payment_route where provider_id = $1) as routes
         from identity.payment_provider where id = $1`,
      [spare.provider.id],
    );
    expect(row.rows[0]).toEqual({ removed: true, erased: true, routes: 0 });
    expect((await op2.get(`/v1/operator/payment-providers/${spare.provider.id}`)).status).toBe(404);
  });

  // ----------------------------------------------------------------------- checkout and invoices

  it('checkout -> mandate -> first payment -> GST invoice: CGST + SGST in the same state, IGST in another', async () => {
    const same = await freeOrg('pay-intra');
    await billingDetails(same, '19');
    const other = await freeOrg('pay-inter');
    await billingDetails(other, '27');
    const before = sent.length;
    const plan = await onPlan(same, 'starter');
    await onPlan(other, 'starter');
    expect(plan.subscription).toMatchObject({
      provider: 'fake',
      status: 'active',
      plan: 'starter',
      interval: 'monthly',
      payment_state: 'paid',
      cancel_at_period_end: false,
      approval_required: false,
      currency: 'INR',
      payment_method: 'Test card ending 4242',
    });
    expect(plan.subscription.subscription_id).toMatch(/^sub_[0-9a-f]{32}$/);
    expect(await planRow(same.tenantId)).toMatchObject({
      plan_key: 'starter',
      payment: 'card',
      provider: 'fake',
    });
    const sub = await subscriptionOf(same.tenantId);
    // the renewal is asked for 48 hours before the end of the period
    expect(sub.next_charge_at.getTime()).toBe(sub.current_period_end.getTime() - 48 * HOUR);
    expect(sub.mandate_id).toBeTruthy();

    const [intra] = await invoicesOf(same.tenantId);
    expect(intra).toMatchObject({
      kind: 'invoice',
      supply_type: 'intra_state',
      taxable: 349_900,
      cgst: 31_491,
      sgst: 31_491,
      igst: 0,
      total: 412_882,
    });
    expect(intra.number).toMatch(/^AT\/\d{4}\/\d{5}$/);
    expect(intra.pdf_key).toBeTruthy();
    const [inter] = await invoicesOf(other.tenantId);
    expect(inter).toMatchObject({
      supply_type: 'inter_state',
      cgst: 0,
      sgst: 0,
      igst: 62_982,
      total: 412_882,
    });

    // the list and the PDF
    const list = await same.admin.get('/v1/plan/invoices');
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({
      id: intra.id,
      number: intra.number,
      kind: 'invoice',
      status: 'paid',
      amount: 412_882,
      amount_taxable: 349_900,
      cgst: 31_491,
      sgst: 31_491,
      igst: 0,
      tax_rate_percent: 18,
      place_of_supply: 'West Bengal (19)',
      url: `/v1/plan/invoices/${intra.id}/pdf`,
    });
    const pdf = await same.admin.get(`/v1/plan/invoices/${intra.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.raw.startsWith('%PDF-')).toBe(true);
    expect(pdf.headers['content-disposition']).toContain(`${intra.number.replace(/\//g, '-')}.pdf`);
    // the invoice mail
    expect(sent.slice(before).some((m) => m.subject.includes(`Invoice ${intra.number}`))).toBe(
      true,
    );
    // tenant isolation: another organisation never gets it
    expect((await other.admin.get(`/v1/plan/invoices/${intra.id}/pdf`)).status).toBe(404);
    expect(
      (await other.admin.get('/v1/plan/invoices')).body.data.map((i: { id: string }) => i.id),
    ).not.toContain(intra.id);
  });

  it('card or UPI AutoPay chosen before the checkout (0.7.1): the plan offers both; the mandate follows the choice', async () => {
    const t = await freeOrg('pay-method');
    const plan = (await t.admin.get('/v1/plan')).body;
    expect(plan.payment_methods).toEqual(['card', 'upi']);
    // a card needs a mobile number (none in the billing details, none sent): 422, nothing recorded
    const noPhone = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'card' });
    expect([noPhone.status, noPhone.body.errors?.[0]?.pointer]).toEqual([422, '/phone']);
    expect(await subscriptionOf(t.tenantId)).toBeUndefined();
    const bad = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'paypal' });
    expect(bad.status).toBe(422);
    const upi = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'upi' });
    expect(upi.status, upi.raw).toBe(200);
    expect(upi.body.subscription).toMatchObject({
      payment_method: 'Test UPI AutoPay (fake)',
      payment_methods: ['card', 'upi'],
    });
  });

  it('billing details: the state is required in India and a GSTIN is checked', async () => {
    const t = await freeOrg('pay-details');
    const empty = await t.admin.get('/v1/plan/billing-details');
    expect(empty.body).toMatchObject({ legal_name: null, country: 'IN', gstin: null });
    const noState = await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'X',
      address_line1: 'Y',
      city: 'Z',
      country: 'IN',
    });
    expect(noState.status).toBe(422);
    const badGstin = await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'X',
      address_line1: 'Y',
      city: 'Z',
      state_code: '27',
      country: 'IN',
      gstin: '27AAPFU0939F1ZX',
    });
    expect(badGstin.status).toBe(422);
    const wrongState = await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'X',
      address_line1: 'Y',
      city: 'Z',
      state_code: '19',
      country: 'IN',
      gstin: '27AAPFU0939F1ZV',
    });
    expect(wrongState.status).toBe(422);
    const ok = await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'Riverside Trust',
      address_line1: '1 Road',
      city: 'Mumbai',
      state_code: '27',
      country: 'IN',
      gstin: '27aapfu0939f1zv',
    });
    expect(ok.status, ok.raw).toBe(200);
    expect(ok.body).toMatchObject({ gstin: '27AAPFU0939F1ZV', state_code: '27' });
  });

  it('invoice numbers have no gap and no duplicate when many payments commit at once', async () => {
    const orgs = await Promise.all(Array.from({ length: 8 }, (_, i) => freeOrg(`pay-conc-${i}`)));
    await Promise.all(orgs.map((t) => onPlan(t, 'starter')));
    const mine = (await Promise.all(orgs.map((t) => invoicesOf(t.tenantId)))).flat();
    expect(mine).toHaveLength(8);
    expect(new Set(mine.map((i) => i.number)).size).toBe(8);
    // the whole series of the year: 1..n, consecutive (every suite issues through the same series)
    const fy = mine[0]!.financial_year;
    const series = await ownerSql(
      `select sequence from identity.billing_invoice where kind = 'invoice' and financial_year = $1 order by sequence`,
      [fy],
    );
    const seqs = series.rows.map((r) => r.sequence as number);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i + 1));
  });

  // ---------------------------------------------------------------------------------- renewals

  it('the scheduler renews on time (48 hours ahead), once per period; an invoice per renewal', async () => {
    const t = await freeOrg('pay-renew');
    await billingDetails(t, '19');
    await onPlan(t, 'starter');
    const sub = await subscriptionOf(t.tenantId);
    const end: Date = sub.current_period_end;
    fakeProviderControl.charges.length = 0;
    // too early: nothing
    let r = await engine.runRenewals(new Date(end.getTime() - 49 * HOUR), { only: [sub.id] });
    expect(r.charged).toBe(0);
    // 47 hours before: charged on the mandate (the fake pays at once); the period advances
    r = await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
    expect(r.charged).toBe(1);
    expect(fakeProviderControl.charges.map((c) => c.amount)).toEqual([412_882]);
    const renewed = await subscriptionOf(t.tenantId);
    expect(renewed.status).toBe('active');
    expect(renewed.current_period_start.getTime()).toBe(end.getTime());
    expect(renewed.current_period_end.getTime()).toBeGreaterThan(end.getTime() + 27 * DAY);
    // idempotent: the same hour again, a second scheduler, does nothing more
    r = await engine.runRenewals(new Date(end.getTime() - 46 * HOUR), { only: [sub.id] });
    expect(r.charged).toBe(0);
    expect(fakeProviderControl.charges).toHaveLength(1);
    const invoices = await invoicesOf(t.tenantId);
    expect(invoices).toHaveLength(2);
    const view = (await t.admin.get('/v1/plan')).body.subscription;
    expect(view.renews_on).toBe(renewed.current_period_end.toISOString().slice(0, 10));
    // a renewal asked for while the debit is pending (a real provider): one open payment per period, polled
    fakeProviderControl.charge = 'pending';
    const end2: Date = renewed.current_period_end;
    await engine.runRenewals(new Date(end2.getTime() - 47 * HOUR), { only: [sub.id] });
    const pending = await ownerSql(
      `select provider_payment_id, status from identity.billing_payment where subscription_id = $1 and status = 'pending'`,
      [sub.id],
    );
    expect(pending.rows).toHaveLength(1);
    expect((await t.admin.get('/v1/plan')).body.subscription.renewal_in_progress).toBe(true);
    settleFakePayment(pending.rows[0].provider_payment_id, 'paid');
    r = await engine.runRenewals(new Date(end2.getTime() - 45 * HOUR), { only: [sub.id] });
    expect(r.polled).toBe(1);
    expect((await subscriptionOf(t.tenantId)).current_period_start.getTime()).toBe(end2.getTime());
    expect(await invoicesOf(t.tenantId)).toHaveLength(3);
  });

  it('above INR 15,000 (a yearly plan) the customer approves the renewal; nothing is debited automatically', async () => {
    const t = await freeOrg('pay-approve');
    await billingDetails(t, '19');
    await onPlan(t, 'starter', 'yearly');
    const sub = await subscriptionOf(t.tenantId);
    const end: Date = sub.current_period_end;
    // asked 7 days before
    expect(sub.next_charge_at.getTime()).toBe(end.getTime() - 7 * DAY);
    fakeProviderControl.charges.length = 0;
    const before = sent.length;
    const r = await engine.runRenewals(new Date(end.getTime() - 7 * DAY + HOUR), {
      only: [sub.id],
    });
    expect(r.approvals).toBe(1);
    expect(fakeProviderControl.charges).toHaveLength(0);
    expect((await subscriptionOf(t.tenantId)).status).toBe('pending_approval');
    expect(sent.slice(before).some((m) => m.subject.includes('Approve your renewal'))).toBe(true);
    const view = (await t.admin.get('/v1/plan')).body.subscription;
    expect(view).toMatchObject({
      payment_state: 'approval_required',
      approval_required: true,
      renewal_amount: 4_128_820,
    });
    // approved: the fake takes the customer's payment at once; the next period, an invoice
    const approved = await t.admin.post('/v1/plan/subscription/approve-renewal');
    expect(approved.status, approved.raw).toBe(200);
    expect(approved.body.subscription).toMatchObject({ status: 'active', payment_state: 'paid' });
    const after = await subscriptionOf(t.tenantId);
    expect(after.current_period_start.getTime()).toBe(end.getTime());
    expect((await invoicesOf(t.tenantId)).map((i) => i.total)).toEqual([4_128_820, 4_128_820]);
    // nothing waits any more
    expect((await t.admin.post('/v1/plan/subscription/approve-renewal')).status).toBe(409);
  });

  it('a failed charge is tried again, then the grace (the plan keeps working), then the Free limits', async () => {
    const t = await freeOrg('pay-dunning');
    await onPlan(t, 'pro');
    const sub = await subscriptionOf(t.tenantId);
    const end: Date = sub.current_period_end;
    fakeProviderControl.charge = 'failed';
    const before = sent.length;
    await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
    let s = await subscriptionOf(t.tenantId);
    expect(s).toMatchObject({ status: 'past_due', renewal_attempts: 1 });
    expect(s.next_charge_at.getTime()).toBe(end.getTime() + HOUR); // 48 hours after the attempt
    expect(
      sent.slice(before).some((m) => m.subject.includes('payment of your Pro plan failed')),
    ).toBe(true);
    // the period ends unpaid: the grace (7 days), the plan row's contract end and grace
    await engine.runRenewals(new Date(end.getTime() + 30 * 60_000), { only: [sub.id] });
    s = await subscriptionOf(t.tenantId);
    expect(s.status).toBe('grace');
    expect(s.grace_ends_at.getTime()).toBe(end.getTime() + 7 * DAY);
    expect(await planRow(t.tenantId)).toMatchObject({
      plan_key: 'pro',
      contract_end: end.toISOString().slice(0, 10),
      grace_days: 7,
    });
    // the retry fails too, the next is 72 hours later
    await engine.runRenewals(new Date(end.getTime() + 2 * HOUR), { only: [sub.id] });
    s = await subscriptionOf(t.tenantId);
    expect(s.renewal_attempts).toBe(2);
    expect(s.next_charge_at.getTime()).toBe(end.getTime() + 74 * HOUR);
    // the grace runs out: lapsed (ED-77's rule then applies the Free limits)
    await engine.runRenewals(new Date(end.getTime() + 7 * DAY + HOUR), { only: [sub.id] });
    expect((await subscriptionOf(t.tenantId)).status).toBe('lapsed');
    expect(sent.slice(before).some((m) => m.subject.includes('Your Pro plan has ended'))).toBe(
      true,
    );
  });

  it('pay now during the grace recovers the plan', async () => {
    const t = await freeOrg('pay-recover');
    await onPlan(t, 'starter');
    const sub = await subscriptionOf(t.tenantId);
    const end: Date = sub.current_period_end;
    fakeProviderControl.charge = 'failed';
    await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
    await engine.runRenewals(new Date(end.getTime() + 60_000), { only: [sub.id] });
    expect((await subscriptionOf(t.tenantId)).status).toBe('grace');
    expect((await t.admin.get('/v1/plan')).body.subscription.payment_state).toBe('payment_failed');
    const paid = await t.admin.post('/v1/plan/subscription/approve-renewal');
    expect(paid.status, paid.raw).toBe(200);
    expect(await subscriptionOf(t.tenantId)).toMatchObject({ status: 'active' });
    expect(await planRow(t.tenantId)).toMatchObject({ contract_end: null, grace_days: null });
  });

  it('cancel at the period end: no renewal, then the grace, the mandate cancelled at the provider', async () => {
    const t = await freeOrg('pay-cancel');
    await onPlan(t, 'starter');
    const sub = await subscriptionOf(t.tenantId);
    const cancelled = await t.admin.post('/v1/plan/subscription/cancel');
    expect(cancelled.status, cancelled.raw).toBe(200);
    expect(cancelled.body.subscription).toMatchObject({
      cancel_at_period_end: true,
      renews_on: null,
    });
    expect((await t.admin.post('/v1/plan/subscription/cancel')).status).toBe(409);
    const end: Date = sub.current_period_end;
    fakeProviderControl.charges.length = 0;
    await engine.runRenewals(new Date(end.getTime() - 47 * HOUR), { only: [sub.id] });
    expect(fakeProviderControl.charges).toHaveLength(0);
    const tokens = fakeProviderControl.cancelledMandates.length;
    await engine.runRenewals(new Date(end.getTime() + 60_000), { only: [sub.id] });
    expect((await subscriptionOf(t.tenantId)).status).toBe('cancelled');
    expect(fakeProviderControl.cancelledMandates.length).toBe(tokens + 1);
    expect(await planRow(t.tenantId)).toMatchObject({
      contract_end: end.toISOString().slice(0, 10),
      grace_days: 7,
    });
  });

  it('change plan: a new subscription replaces the current one once paid (no proration), the old mandate ends', async () => {
    const t = await freeOrg('pay-change');
    await onPlan(t, 'starter');
    const old = await subscriptionOf(t.tenantId);
    // the same plan and interval again: 409
    expect(
      (await t.admin.post('/v1/plan/checkout', { plan: 'starter', interval: 'monthly' })).status,
    ).toBe(409);
    const cancelledBefore = fakeProviderControl.cancelledMandates.length;
    await onPlan(t, 'pro');
    const now = await subscriptionOf(t.tenantId);
    expect(now.plan_key).toBe('pro');
    expect(now.id).not.toBe(old.id);
    const prev = await ownerSql('select status from identity.plan_subscription where id = $1', [
      old.id,
    ]);
    expect(prev.rows[0].status).toBe('replaced');
    expect(fakeProviderControl.cancelledMandates.length).toBe(cancelledBefore + 1);
    expect(await planRow(t.tenantId)).toMatchObject({
      plan_key: 'pro',
      provider_ref: now.reference,
    });
    // back down to Starter yearly: allowed (no proration either way)
    await onPlan(t, 'starter', 'yearly');
    expect((await subscriptionOf(t.tenantId)).plan_key).toBe('starter');
  });

  it("a confirmation of another organisation's payment is refused and changes nothing", async () => {
    const a = await freeOrg('pay-iso-a');
    await onPlan(a, 'starter');
    const b = await freeOrg('pay-iso-b');
    const aPay = await ownerSql(
      `select id::text as id from identity.billing_payment where tenant_id = $1 limit 1`,
      [a.tenantId],
    );
    const res = await b.admin.post('/v1/plan/checkout/confirm', {
      checkout_id: aPay.rows[0].id,
      razorpay_payment_id: 'pay_Stolen0000001',
      razorpay_signature: 'ab'.repeat(32),
    });
    expect([res.status, res.body.code]).toEqual([400, 'payment-verification-failed']);
    expect((await planRow(b.tenantId))?.plan_key ?? 'free').toBe('free');
  });

  // ------------------------------------------------------------------------- refunds and webhooks

  it('a paid but unfinished sign-up is refunded through the provider that took it, with a credit note', async () => {
    const signupId = uuidv7();
    const email = `unfinished-${signupId.slice(-8)}@example.org`;
    await ownerSql(
      `insert into identity.signup_request (id, email, display_name, organisation_name, password_hash, status,
                                           plan_key, expires_at, verified_at, created_at)
       values ($1, $2, 'Una Finished', 'Never made', 'not-a-real-hash', 'pending', 'starter',
               now() + interval '1 day', now() - interval '9 days', now() - interval '9 days')`,
      [signupId, email],
    );
    const started = await engine.startCheckout({
      owner: { kind: 'signup', signupId },
      plan: 'starter',
      interval: 'monthly',
      payer: { name: 'Una Finished', email },
      customerName: 'Never made',
      createdBy: 'signup',
    });
    expect(started.status).toBe('paid');
    const subId = started.status === 'paid' ? started.subscription.id : '';
    await ownerSql(
      `update identity.plan_subscription set activated_at = now() - interval '8 days' where id = $1`,
      [subId],
    );
    const refunds = fakeProviderControl.refunds.length;
    sent.length = 0;
    const out = await app.get(UnfinishedSignupsSweep).run(new Date(), { only: [subId] });
    const mine = out.find((o) => o.subscriptionId === `sub_${subId.replace(/-/g, '')}`);
    expect(mine).toMatchObject({ refund: 'refunded' });
    expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
    expect(fakeProviderControl.refunds.at(-1)!.amount).toBe(412_882);
    const docs = await ownerSql(
      `select kind, number, amount_total::int as total, original_invoice_id::text as original
         from identity.billing_invoice where subscription_id = $1 order by created_at`,
      [subId],
    );
    expect(docs.rows.map((r) => r.kind)).toEqual(['invoice', 'credit_note']);
    expect(docs.rows[1]).toMatchObject({ total: 412_882 });
    expect(docs.rows[1].number).toMatch(/^CN\/\d{4}\/\d{5}$/);
    expect(
      sent.some(
        (m) => m.to === email && m.subject.includes('We cancelled your Asset Tracker subscription'),
      ),
    ).toBe(true);
    // a second run does nothing
    const again = await app.get(UnfinishedSignupsSweep).run(new Date(), { only: [subId] });
    expect(again.map((o) => o.subscriptionId)).not.toContain(mine!.subscriptionId);
    expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
    // the console lists it as done
    const { op } = await operator();
    const list = await op.get('/v1/operator/unfinished-signups');
    expect(
      list.body.data.find(
        (r: { subscription_id: string }) => r.subscription_id === mine!.subscriptionId,
      ),
    ).toMatchObject({ state: 'done', refund_status: 'refunded' });
  });

  it('webhooks: the signature first; each event id once PER provider; a pending renewal is completed', async () => {
    const { op, creds } = await operator();
    const a = await addFakeProvider(op, creds, `Hooks A ${uniq()}`);
    const { op: op2, creds: creds2 } = await operator();
    const b = await addFakeProvider(op2, creds2, `Hooks B ${uniq()}`);
    const event = {
      id: `evt_${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
      event: 'payment.captured',
      payment_id: 'fakepay_unknown',
    };
    const bad = await webhook(a.provider.id, randomBytes(8).toString('hex'), event);
    expect([bad.status, bad.body.code]).toEqual([400, 'payment-verification-failed']);
    const first = await webhook(a.provider.id, a.webhookSecret, event);
    expect(first.body).toEqual({ received: true, outcome: 'unknown_payment' });
    const dup = await webhook(a.provider.id, a.webhookSecret, event);
    expect(dup.body.outcome).toBe('duplicate');
    // the same event id from ANOTHER provider is its own event
    const other = await webhook(b.provider.id, b.webhookSecret, event);
    expect(other.body.outcome).toBe('unknown_payment');
    expect((await webhook(uuidv7(), a.webhookSecret, event)).status).toBe(404);

    // a renewal pending at provider A completes by its webhook
    await op.post(`/v1/operator/payment-providers/${a.provider.id}/test`);
    await ensureRoute(a.provider.id, { country: ROUTING_COUNTRY.paymentsWebhooks });
    await op.post(`/v1/operator/payment-providers/${a.provider.id}/enable`);
    const t = await freeOrg('pay-hook');
    await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'Hook Ltd',
      address_line1: '1',
      city: 'C',
      country: ROUTING_COUNTRY.paymentsWebhooks,
    });
    await onPlan(t, 'starter');
    const sub = await subscriptionOf(t.tenantId);
    expect(sub.provider_id).toBe(a.provider.id);
    fakeProviderControl.charge = 'pending';
    await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
      only: [sub.id],
    });
    const pay = await ownerSql(
      `select provider_payment_id from identity.billing_payment where subscription_id = $1 and status = 'pending'`,
      [sub.id],
    );
    settleFakePayment(pay.rows[0].provider_payment_id, 'paid');
    const done = await webhook(a.provider.id, a.webhookSecret, {
      id: `evt_${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
      event: 'payment.captured',
      payment_id: pay.rows[0].provider_payment_id,
    });
    expect(done.body.outcome).toBe('paid');
    expect((await subscriptionOf(t.tenantId)).current_period_start.getTime()).toBe(
      sub.current_period_end.getTime(),
    );
    // the event log holds no payload, per provider
    const events = await ownerSql(
      `select provider_id::text as p, outcome from identity.payment_event where event_id = $1 order by received_at`,
      [event.id],
    );
    expect(events.rows).toEqual([
      { p: a.provider.id, outcome: 'unknown_payment' },
      { p: b.provider.id, outcome: 'unknown_payment' },
    ]);
  });

  // ------------------------------------------------------------------------- 0.7.2 follow-ups

  it("a provider that needs the payer's mobile number says so (phone_required); the number given is kept", async () => {
    fakeProviderControl.phone = 'always';
    try {
      const t = await freeOrg('pay-phone');
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan).toMatchObject({ phone_required: true, payment_methods: ['card', 'upi'] });
      // UPI AutoPay too: refused without a number, before anything is recorded
      const none = await t.admin.post('/v1/plan/checkout', { plan: 'starter', method: 'upi' });
      expect([none.status, none.body.errors?.[0]?.code]).toEqual([422, 'phone-required']);
      expect(none.body.errors[0].message).toContain('country code');
      expect(await subscriptionOf(t.tenantId)).toBeUndefined();
      const paid = await t.admin.post('/v1/plan/checkout', {
        plan: 'starter',
        method: 'upi',
        phone: '+919000090017',
      });
      expect(paid.status, paid.raw).toBe(200);
      // no billing details yet: they show the number given at the checkout, and later payments use it
      const details = await t.admin.get('/v1/plan/billing-details');
      expect(details.body).toMatchObject({ phone: '+919000090017', updated_at: null });
    } finally {
      fakeProviderControl.phone = 'card';
    }
    expect(
      (await (await freeOrg('pay-phone-card')).admin.get('/v1/plan')).body.phone_required,
    ).toBe(false);
  });

  it('an operator refunds a payment in part, then the rest: idempotent, never above what is left, a credit note each, audited; the plan stays', async () => {
    const t = await freeOrg('pay-refund');
    await billingDetails(t, '29');
    await onPlan(t, 'starter');
    const { op, creds } = await operator();
    const url = (paymentId: string) =>
      `/v1/operator/organisations/${t.tenantId}/payments/${paymentId}/refund`;
    const detail = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
    expect(detail.status, detail.raw).toBe(200);
    expect(detail.body.payments).toHaveLength(1);
    const payment = detail.body.payments[0];
    expect(payment).toMatchObject({
      kind: 'first',
      plan: 'starter',
      amount: 412_882,
      refunded_amount: 0,
      refundable_amount: 412_882,
      refunds: [],
    });
    expect(payment.invoice_number).toMatch(/^AT\/\d{4}\/\d{5}$/);
    const key = `rf-${uniq().replace(/[^A-Za-z0-9]/g, '')}`;
    const body = { amount: 100_000, reason: 'Charged twice by mistake.', idempotency_key: key };

    // the authenticator code again: a wrong one is refused (and audited), nothing refunded
    const refunds = fakeProviderControl.refunds.length;
    const wrong = await op.post(url(payment.id), { ...body, code: '000000' });
    expect([wrong.status, wrong.body.code]).toEqual([422, 'mfa-invalid-code']);
    expect(fakeProviderControl.refunds.length).toBe(refunds);
    expect((await op.post(url(payment.id), { ...body, reason: '', code: '000000' })).status).toBe(
      422,
    );

    sent.length = 0;
    const first = await op.post(url(payment.id), { ...body, code: operatorCode(creds, 0) });
    expect(first.status, first.raw).toBe(200);
    expect(first.body).toMatchObject({
      replayed: false,
      refund: { amount: 100_000, status: 'processed', reason: 'Charged twice by mistake.' },
      payment: { refunded_amount: 100_000, refundable_amount: 312_882 },
    });
    expect(first.body.refund.credit_note_number).toMatch(/^CN\/\d{4}\/\d{5}$/);
    expect(fakeProviderControl.refunds.at(-1)).toMatchObject({ amount: 100_000 });
    expect(fakeProviderControl.refunds.at(-1)!.reference).toMatch(/^atr[0-9a-f]{20}$/);
    // a repeat of the same request (a retry, a double click): the first refund, nothing sent again
    const again = await op.post(url(payment.id), { ...body, code: '000000' });
    expect(again.status, again.raw).toBe(200);
    expect(again.body).toMatchObject({ replayed: true, refund: { id: first.body.refund.id } });
    expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
    // never above what is left
    const tooMuch = await op.post(url(payment.id), {
      amount: 312_883,
      reason: 'Too much',
      idempotency_key: `${key}b`,
      code: operatorCode(creds, 1),
    });
    expect([tooMuch.status, tooMuch.body.errors?.[0]?.pointer]).toEqual([422, '/amount']);
    // the rest (no amount: all that is left), by another operator
    const second = await signedInOperator(app, 'payments');
    const rest = await second.op.post(url(payment.id), {
      reason: 'Customer left.',
      idempotency_key: `${key}c`,
      code: operatorCode(second.creds, 0),
    });
    expect(rest.status, rest.raw).toBe(200);
    expect(rest.body.payment).toMatchObject({ refunded_amount: 412_882, refundable_amount: 0 });
    expect(rest.body.payment.refunds).toHaveLength(2);
    const done = await second.op.post(url(payment.id), {
      reason: 'Once more',
      idempotency_key: `${key}d`,
      code: operatorCode(second.creds, 1),
    });
    expect(done.status).toBe(409);
    // another organisation's id with this payment: not found
    const other = await freeOrg('pay-refund-other');
    const third = await signedInOperator(app, 'payments');
    const foreign = await third.op.post(
      `/v1/operator/organisations/${other.tenantId}/payments/${payment.id}/refund`,
      { reason: 'Wrong one', idempotency_key: `${key}e`, code: operatorCode(third.creds, 0) },
    );
    expect(foreign.status).toBe(404);

    // the credit notes: their own series, the GST (IGST: another state) in proportion, together the invoice
    const docs = await invoicesOf(t.tenantId);
    expect(docs.map((d) => d.kind)).toEqual(['invoice', 'credit_note', 'credit_note']);
    const [inv, cn1, cn2] = docs;
    expect(cn1).toMatchObject({ total: 100_000, igst: 15_254, taxable: 84_746, original: inv!.id });
    expect(cn2).toMatchObject({ total: 312_882, igst: 47_728, original: inv!.id });
    expect(cn1!.igst + cn2!.igst).toBe(inv!.igst);
    expect(cn1!.taxable + cn2!.taxable).toBe(inv!.taxable);
    // the customer sees them in Plan and billing, and got them by mail
    const list = (await t.admin.get('/v1/plan/invoices')).body.data;
    expect(list.filter((i: { kind: string }) => i.kind === 'credit_note')).toHaveLength(2);
    expect(sent.some((m) => m.subject === `Credit note ${cn1!.number}`)).toBe(true);
    // the subscription is not changed: the plan stays until its period ends
    expect(await subscriptionOf(t.tenantId)).toMatchObject({
      status: 'active',
      plan_key: 'starter',
    });
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('starter');
    // the operator audit log: the wrong code, then each refund with its reason and credit note
    const audit = await ownerSql(
      `select outcome, detail from identity.operator_audit
        where action = 'operator.billing.payment_refunded' and tenant_id = $1 order by at`,
      [t.tenantId],
    );
    expect(audit.rows.map((r) => r.outcome)).toEqual(['failed', 'succeeded', 'succeeded']);
    expect(audit.rows[0].detail).toMatchObject({ reason: 'code' });
    expect(audit.rows[1].detail).toMatchObject({
      payment_id: payment.id,
      amount: 100_000,
      reason: 'Charged twice by mistake.',
      credit_note: cn1!.number,
      full: false,
    });
  });

  it("a refund's state follows the provider: refused (released), pending then processed by webhook, a lost answer settled by webhook", async () => {
    const { op, creds } = await operator();
    const p = await addFakeProvider(op, creds, `Refunds ${uniq()}`);
    await op.post(`/v1/operator/payment-providers/${p.provider.id}/test`);
    await ensureRoute(p.provider.id, { country: ROUTING_COUNTRY.paymentsRefunds });
    await op.post(`/v1/operator/payment-providers/${p.provider.id}/enable`);
    const t = await freeOrg('pay-refund-state');
    await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'Refund Ltd',
      address_line1: '1 Way',
      city: 'Somewhere',
      country: ROUTING_COUNTRY.paymentsRefunds,
    });
    await onPlan(t, 'starter');
    const payment = (await op.get(`/v1/operator/organisations/${t.tenantId}/plan`)).body
      .payments[0];
    expect(payment).toMatchObject({ provider: 'fake', amount: 412_882 });
    const url = `/v1/operator/organisations/${t.tenantId}/payments/${payment.id}/refund`;
    const key = `rs-${uniq().replace(/[^A-Za-z0-9]/g, '')}`;
    const refundsOf = async () =>
      (await op.get(`/v1/operator/organisations/${t.tenantId}/plan`)).body.payments[0];

    // refused by the provider: failed, nothing refunded, the amount free again
    fakeProviderControl.refund = 'failed';
    const refused = await op.post(url, {
      amount: 50_000,
      reason: 'Refused one',
      idempotency_key: `${key}a`,
      code: operatorCode(creds, 1),
    });
    expect([refused.status, refused.body.code]).toEqual([502, 'payment-provider-error']);
    let now = await refundsOf();
    expect(now.refunds.map((r: { status: string }) => r.status)).toEqual(['failed']);
    expect(now).toMatchObject({ refunded_amount: 0, refundable_amount: 412_882 });

    // pending at the provider: the credit note is issued; the provider's webhook processes it
    fakeProviderControl.refund = 'pending';
    const a = await signedInOperator(app, 'payments');
    const pending = await a.op.post(url, {
      amount: 50_000,
      reason: 'Partly',
      idempotency_key: `${key}b`,
      code: operatorCode(a.creds, 0),
    });
    expect(pending.status, pending.raw).toBe(200);
    expect(pending.body.refund).toMatchObject({ status: 'pending', amount: 50_000 });
    expect(pending.body.refund.credit_note_number).toMatch(/^CN\//);
    const theirs = (
      await ownerSql(`select provider_refund_id from identity.billing_refund where id = $1`, [
        pending.body.refund.id,
      ])
    ).rows[0].provider_refund_id;
    const processed = await webhook(p.provider.id, p.webhookSecret, {
      id: `evt_${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
      event: 'refund.processed',
      payment_id: 'fakepay_any',
      refund_id: theirs,
    });
    expect(processed.body.outcome).toBe('refund_processed');

    // the provider's answer lost: requested, the amount kept aside, no credit note until its webhook settles it
    fakeProviderControl.refund = 'unreachable';
    const lost = await a.op.post(url, {
      amount: 1_000,
      reason: 'Lost answer',
      idempotency_key: `${key}c`,
      code: operatorCode(a.creds, 1),
    });
    expect([lost.status, lost.body.code]).toEqual([502, 'payment-provider-error']);
    now = await refundsOf();
    expect(now.refunds.map((r: { status: string }) => r.status)).toEqual([
      'failed',
      'processed',
      'requested',
    ]);
    expect(now.refunds[2].credit_note_number).toBeNull();
    expect(now).toMatchObject({ refunded_amount: 51_000, refundable_amount: 361_882 });
    const ours = `atr${now.refunds[2].id.replace(/-/g, '').slice(-20)}`;
    const settled = await webhook(p.provider.id, p.webhookSecret, {
      id: `evt_${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
      event: 'refund.processed',
      payment_id: 'fakepay_any',
      refund_id: ours,
    });
    expect(settled.body.outcome).toBe('refund_processed');
    now = await refundsOf();
    expect(now.refunds[2].status).toBe('processed');
    expect(now.refunds[2].credit_note_number).toMatch(/^CN\//);
    // a later "failed" for a processed refund changes nothing; the credit notes carry the GST of their share (IGST)
    const late = await webhook(p.provider.id, p.webhookSecret, {
      id: `evt_${uniq().replace(/[^A-Za-z0-9]/g, '')}`,
      event: 'refund.failed',
      payment_id: 'fakepay_any',
      refund_id: theirs,
    });
    expect(late.body.outcome).toBe('unchanged');
    const cns = (await invoicesOf(t.tenantId)).filter((d) => d.kind === 'credit_note');
    expect(cns.map((c) => [c.total, c.igst + c.cgst + c.sgst])).toEqual([
      [50_000, 7_627],
      [1_000, 153],
    ]);
  });
});
