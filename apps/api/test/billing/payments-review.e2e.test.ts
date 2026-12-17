import 'reflect-metadata';
import { createHmac, randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BillingEngine,
  fakeProviderControl,
  settleFakePayment,
  UnfinishedSignupsSweep,
} from '../../src/billing/index.js';
import { IdentityDb } from '../../src/identity/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import type { MailTransport, OutgoingMail } from '../../src/mail/index.js';
import { MAIL_TRANSPORT } from '../../src/platform/index.js';
import { SignupService } from '../../src/signup/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  freshIp,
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
} from './support.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** The built-in fake's country (no console provider routes it). */
const COUNTRY = ROUTING_COUNTRY.review;
/** The country this suite routes to its own console providers (webhooks). */
const ROUTED = ROUTING_COUNTRY.reviewRouted;
/** The suite's limit of public billing requests per address and throttle window (the default is far higher). */
const PUBLIC_LIMIT = 6;

/**
 * Regression tests of the independent payments security review of 2026-12-15 (AUDIT B.102), against the real database
 * (direct and through PgBouncer) with the fake provider:
 *  1. a paid creation that the sweep abandoned and refunded can never be claimed (in the app and the public sign-up,
 *     even with a link extended past the sweep); the claim and the sweep exclude each other; attach refuses it;
 *  2. unsigned webhook bodies are never stored; the public billing routes are limited per address;
 *  3. cancel inside the debit window stops the debit, or refunds it when it can no longer be stopped;
 *  4. an order of a superseded attempt (another provider, or the same one again) is still matched; a second payment of
 *     the same renewal is refunded, never lost;
 *  5. a late "active" mandate event never revives a cancelled mandate;
 *  6. a provider's mode change needs the authenticator code and a new connection test;
 *  7. an unpaid checkout expires: a payment arriving later is refunded, never activates anything;
 *  9. a "paid" answer without an amount is refused; a provider's own message never reaches the customer;
 *  GST (founder decision 2026-12-15): an Indian card pays GST whatever billing country was typed; a foreign card is an
 *     export and the GST part is refunded with a credit note.
 * Razorpay's own cases (8, a late token event, a debit Razorpay cannot stop): razorpay.e2e.test.ts.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`payments security review (${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let engine: BillingEngine;
  let signups: SignupService;
  const sent: OutgoingMail[] = [];
  const ownProviders: string[] = [];

  beforeAll(async () => {
    ({ app } = await startApp({
      OPERATOR_DATABASE_URL: env.operatorUrl!,
      BILLING_SUPPLIER_STATE_CODE: '19',
      BILLING_DEFAULT_COUNTRY: COUNTRY,
      BILLING_PUBLIC_MAX_PER_IP: String(PUBLIC_LIMIT),
      BILLING_CHECKOUT_EXPIRY_HOURS: '24',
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
  });

  afterAll(async () => {
    for (const id of ownProviders) {
      await retireProvider(id);
    }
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
    fakeProviderControl.chargeCancel = 'cancelled';
    fakeProviderControl.international = false;
  });

  // ------------------------------------------------------------------------------------- helpers

  const freeOrg = (label: string): Promise<TenantFixture> =>
    createTenant(app, tenancy, label, { plan: 'free' });

  const operator = () => signedInOperator(app, 'review');

  async function addFakeProvider(
    op: OperatorClient,
    creds: Awaited<ReturnType<typeof operator>>['creds'],
  ) {
    const webhookSecret = randomBytes(16).toString('hex');
    const res = await op.post('/v1/operator/payment-providers', {
      kind: 'fake',
      label: `Review ${uniq()}`,
      secrets: { webhook_secret: webhookSecret },
      code: operatorCode(creds, 0),
    });
    expect(res.status, res.raw).toBe(201);
    ownProviders.push(res.body.id);
    await op.post(`/v1/operator/payment-providers/${res.body.id}/test`);
    await addRoute(res.body.id, { country: ROUTED });
    const enabled = await op.post(`/v1/operator/payment-providers/${res.body.id}/enable`);
    expect(enabled.status, enabled.raw).toBe(200);
    return { id: res.body.id as string, webhookSecret };
  }

  let providers: Promise<Array<{ id: string; webhookSecret: string }>> | null = null;
  /** Two console fake providers with webhooks, routed for {@link ROUTED} (A first, so A is preselected). */
  function routedProviders() {
    providers ??= (async () => {
      const { op, creds } = await operator();
      const a = await addFakeProvider(op, creds);
      const { op: op2, creds: creds2 } = await operator();
      const b = await addFakeProvider(op2, creds2);
      return [a, b];
    })();
    return providers;
  }

  async function routedOrg(label: string) {
    // the payments suite PUTs the whole routing list back at one point: our rules are put back when missing
    for (const p of await routedProviders()) {
      await addRoute(p.id, { country: ROUTED });
    }
    const t = await freeOrg(label);
    const det = await t.admin.put('/v1/plan/billing-details', {
      legal_name: `${label} Ltd`,
      address_line1: '1 Way',
      city: 'Somewhere',
      country: ROUTED,
    });
    expect(det.status, det.raw).toBe(200);
    return t;
  }

  async function hook(providerId: string, secret: string, body: object, ip = freshIp()) {
    const raw = JSON.stringify(body);
    const url = `/v1/billing/webhooks/${providerId}`;
    const res = await app.inject({
      method: 'POST',
      url,
      payload: raw,
      headers: {
        'content-type': 'application/json',
        'x-fake-signature': createHmac('sha256', secret).update(raw).digest('hex'),
        'x-forwarded-for': ip,
      },
    });
    observe('POST', url, res.statusCode);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
  }

  const evt = () => `evt_${uniq().replace(/[^A-Za-z0-9]/g, '')}`;

  const subscriptionOf = async (tenantId: string) =>
    (
      await ownerSql(
        `select s.id::text as id, s.reference, s.status, s.current_period_start, s.current_period_end,
                s.cancel_at_period_end, s.mandate_id::text as mandate_id, s.provider_id::text as provider_id
           from identity.plan_subscription s
           join identity.tenant_plan p on p.provider_ref = s.reference and p.tenant_id = s.tenant_id
          where s.tenant_id = $1`,
        [tenantId],
      )
    ).rows[0];

  const paymentsOf = async (subId: string) =>
    (
      await ownerSql(
        `select id::text as id, kind, status, provider_id::text as provider_id, provider_order_id, provider_payment_id,
                amount_taxable::int as taxable, amount_tax::int as tax, amount_total::int as total,
                refunded_amount::int as refunded, period_start
           from identity.billing_payment where subscription_id = $1 order by created_at`,
        [subId],
      )
    ).rows;

  const newEmail = (label: string) => `${label}-${uniq()}@review.example`;

  /**
   * The sweep of unfinished sign-ups 8 days ahead, for THIS row only. Unscoped, a clock moved 8 days ahead takes every
   * paid creation of the shared database that is not claimed yet: prices.e2e's "Create an organisation" was paid and
   * swept before its claim, and answered 400 payment-verification-failed (CI, 2026-12-16, PgBouncer; AUDIT B.115).
   */
  const sweepOnly = (subId: string) =>
    app.get(UnfinishedSignupsSweep).run(new Date(Date.now() + 8 * DAY), { only: [subId] });

  /** A verified public sign-up whose link holder confirmed the password: its link token. */
  async function verifiedSignup(email: string): Promise<string> {
    const res = await new Client(app).post('/v1/signup', {
      display_name: 'Rev Iewer',
      email,
      password: 'Review test passphrase 2026',
      form_token: await signups.formToken(Date.now() - 10_000),
      website: '',
      accept_terms: true,
    });
    expect(res.status, res.raw).toBe(202);
    const mail = sent.filter((m) => m.to === email).at(-1)!;
    const token = decodeURIComponent(
      /\/signup\/verify\?token=([A-Za-z0-9_%-]+)/.exec(mail.text)![1]!,
    );
    expect((await new Client(app).post('/v1/signup/verify', { token })).status).toBe(200);
    const pw = await new Client(app).post('/v1/signup/password', {
      token,
      password: 'Review test passphrase 2026',
    });
    expect(pw.status, pw.raw).toBe(200);
    return token;
  }

  // ------------------------------------------------------------------- 1. abandoned paid creations

  it('1: an in-app paid creation that the sweep abandoned and refunded can never be claimed', async () => {
    const t = await freeOrg('rv-sweep');
    const email = t.adminEmail.toLowerCase();
    const started = await engine.startCheckout({
      owner: { kind: 'in_app', email, signupId: uuidv7() },
      plan: 'pro',
      interval: 'yearly',
      payer: { name: 'Mallory', email },
      customerName: 'Never finished',
      createdBy: `in_app:${email}`,
    });
    expect(started.status).toBe('paid');
    const subId = started.status === 'paid' ? started.subscription.id : '';
    const [pay] = await paymentsOf(subId);
    const swept = await sweepOnly(subId);
    expect(swept.find((s) => s.subscriptionId === `sub_${subId.replace(/-/g, '')}`)).toMatchObject({
      refund: 'refunded',
    });
    // the second call of "Create an organisation" with the old checkout id: refused, nothing created
    const name = `Free Pro ${uniq()}`;
    const res = await t.admin.post('/v1/auth/new-organisation', {
      organisation_name: name,
      plan: 'pro',
      checkout_id: pay.id,
      provider_response: { any: 'thing' },
    });
    expect([res.status, res.body.code]).toEqual([400, 'payment-verification-failed']);
    const plan = await ownerSql(
      `select p.tenant_id from identity.tenant_plan p join identity.plan_subscription s on s.reference = p.provider_ref
        where s.id = $1`,
      [subId],
    );
    expect(plan.rows).toEqual([]);
    const sub = await ownerSql(
      `select tenant_id, status from identity.plan_subscription where id = $1`,
      [subId],
    );
    expect(sub.rows[0]).toEqual({ tenant_id: null, status: 'abandoned' });
    // and the refusal is in the security log
    const logged = await ownerSql(
      `select count(*)::int as n from identity.security_event
        where detail->>'kind' = 'payment_verification_failed' and detail->>'reason' = 'abandoned'`,
    );
    expect(logged.rows[0].n).toBeGreaterThan(0);
  });

  it('1: the public sign-up cannot claim an abandoned payment either (a link extended past the sweep)', async () => {
    const email = newEmail('rv-public');
    const token = await verifiedSignup(email);
    const row = await ownerSql(
      `select id::text as id from identity.signup_request where email = $1`,
      [email],
    );
    const signupId = row.rows[0].id as string;
    const started = await engine.startCheckout({
      owner: { kind: 'signup', signupId },
      plan: 'pro',
      interval: 'monthly',
      payer: { name: 'Rev Iewer', email },
      customerName: 'Abandoned Pro',
      createdBy: 'signup',
    });
    const subId = started.status === 'paid' ? started.subscription.id : '';
    const [pay] = await paymentsOf(subId);
    await sweepOnly(subId);
    const browser = new Client(app);
    const res = await browser.post('/v1/signup/checkout', {
      token,
      plan: 'pro',
      organisation_name: `Abandoned ${uniq()}`,
      checkout_id: pay.id,
      provider_response: { any: 'thing' },
    });
    expect([res.status, res.body.code]).toEqual([400, 'payment-verification-failed']);
    expect(
      (await ownerSql(`select tenant_id from identity.plan_subscription where id = $1`, [subId]))
        .rows[0].tenant_id,
    ).toBeNull();
    // the link still works: a new paid sign-up pays again (the fake pays at once) and is created
    const fresh = await new Client(app).post('/v1/signup/checkout', {
      token,
      plan: 'starter',
      organisation_name: `Paid again ${uniq()}`,
    });
    expect(fresh.status, fresh.raw).toBe(201);
  });

  it('1: the claim and the sweep exclude each other; attach refuses an abandoned subscription', async () => {
    const email = newEmail('rv-claim');
    const started = await engine.startCheckout({
      owner: { kind: 'in_app', email, signupId: uuidv7() },
      plan: 'starter',
      interval: 'monthly',
      payer: { name: 'Claimer', email },
      customerName: 'Claimed',
      createdBy: `in_app:${email}`,
    });
    const subId = started.status === 'paid' ? started.subscription.id : '';
    // a creation in progress claimed it: the sweep (even long after) leaves it alone
    const claimed = await engine.claimForCreation(subId);
    expect(claimed.id).toBe(subId);
    const swept = await sweepOnly(subId);
    expect(swept.map((s) => s.subscriptionId)).not.toContain(`sub_${subId.replace(/-/g, '')}`);
    // a second claim while the first holds it is refused
    await expect(engine.claimForCreation(subId)).rejects.toMatchObject({
      code: 'payment-verification-failed',
    });
    // released (the creation failed): the sweep takes it, and then neither a claim nor attach can use it
    await engine.releaseClaim(subId);
    await sweepOnly(subId);
    await expect(engine.claimForCreation(subId)).rejects.toMatchObject({
      code: 'payment-verification-failed',
    });
    const t = await freeOrg('rv-attach');
    await expect(
      app.get(IdentityDb).tx((itx) => engine.attach(itx, subId, t.tenantId)),
    ).rejects.toThrow();
    expect(
      (await ownerSql(`select tenant_id from identity.plan_subscription where id = $1`, [subId]))
        .rows[0].tenant_id,
    ).toBeNull();
  });

  it('1: a sweep limited to some rows (`only`) leaves every other paid creation alone, even 8 days ahead (AUDIT B.115)', async () => {
    const paidCreation = async (label: string) => {
      const email = newEmail(label);
      const started = await engine.startCheckout({
        owner: { kind: 'in_app', email, signupId: uuidv7() },
        plan: 'starter',
        interval: 'monthly',
        payer: { name: 'Scoped', email },
        customerName: label,
        createdBy: `in_app:${email}`,
      });
      expect(started.status).toBe('paid');
      return started.status === 'paid' ? started.subscription.id : '';
    };
    const swept = await paidCreation('rv-scope-swept');
    const other = await paidCreation('rv-scope-other');
    const out = await sweepOnly(swept);
    expect(out.map((s) => s.subscriptionId)).toEqual([`sub_${swept.replace(/-/g, '')}`]);
    // the other one (another suite's creation about to claim its payment) is still claimable
    expect((await engine.claimForCreation(other)).id).toBe(other);
    await engine.releaseClaim(other);
    await sweepOnly(other);
  });

  // ------------------------------------------------------------- 2. unsigned bodies, rate limits

  it('2: unsigned PayU bodies are answered 200 and never stored; a refund notice is kept only when it names our refund', async () => {
    const { op, creds } = await operator();
    const added = await op.post('/v1/operator/payment-providers', {
      kind: 'payu',
      label: `Review PayU ${uniq()}`,
      mode: 'test',
      key_id: `k${randomBytes(4).toString('hex')}`,
      secrets: { salt: randomBytes(16).toString('hex') },
      code: operatorCode(creds, 0),
    });
    expect(added.status, added.raw).toBe(201);
    ownProviders.push(added.body.id);
    const url = `/v1/billing/webhooks/${added.body.id}`;
    const statuses: number[] = [];
    // fresh addresses: the per-address limit is counted in the shared throttle table, and fixed ones (203.0.113.70-75)
    // reached it after six runs within one window (429, AUDIT B.115)
    for (let i = 0; i < 4; i++) {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json', 'x-forwarded-for': freshIp() },
        payload: JSON.stringify({ junk: i, pad: 'x'.repeat(500) }),
      });
      observe('POST', url, res.statusCode);
      statuses.push(res.statusCode);
    }
    // an unsigned refund notice naming no refund of ours: not stored either
    const notice = await app.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': freshIp() },
      payload: JSON.stringify({
        action: 'refund',
        token: `atr${'0'.repeat(20)}`,
        status: 'success',
      }),
    });
    observe('POST', url, notice.statusCode);
    statuses.push(notice.statusCode);
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    const rows = await ownerSql(
      `select count(*)::int as n from identity.payment_event where provider_id = $1`,
      [added.body.id],
    );
    expect(rows.rows[0].n).toBe(0);
  });

  it('2: the public billing routes are limited per address (429 with Retry-After); other addresses go on', async () => {
    const id = uuidv7();
    const codes: number[] = [];
    const ip = freshIp();
    for (let i = 0; i < PUBLIC_LIMIT + 2; i++) {
      const res = await app.inject({
        method: 'POST',
        url: i % 2 ? `/v1/billing/webhooks/${id}` : `/v1/billing/checkout-return/${id}`,
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        payload: '{}',
      });
      observe(
        'POST',
        i % 2 ? `/v1/billing/webhooks/${id}` : `/v1/billing/checkout-return/${id}`,
        res.statusCode,
      );
      codes.push(res.statusCode);
      if (res.statusCode === 429) expect(res.headers['retry-after']).toBeTruthy();
    }
    expect(codes.slice(0, PUBLIC_LIMIT).every((c) => c !== 429)).toBe(true);
    expect(codes.slice(PUBLIC_LIMIT)).toEqual([429, 429]);
    const other = await app.inject({
      method: 'POST',
      url: `/v1/billing/webhooks/${id}`,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': freshIp() },
      payload: '{}',
    });
    observe('POST', `/v1/billing/webhooks/${id}`, other.statusCode);
    expect(other.statusCode).toBe(404);
  });

  // ------------------------------------------------------------ 3. cancel inside the debit window

  it('3: cancel inside the debit window stops a debit the provider can stop; the renewal never happens', async () => {
    const t = await routedOrg('rv-cancel-stop');
    const [a] = await routedProviders();
    expect((await t.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
    const sub = await subscriptionOf(t.tenantId);
    fakeProviderControl.charge = 'pending';
    await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
      only: [sub.id],
    });
    const pending = (await paymentsOf(sub.id)).find((p) => p.status === 'pending')!;
    expect(pending).toBeTruthy();
    const cancelled = await t.admin.post('/v1/plan/subscription/cancel');
    expect(cancelled.status, cancelled.raw).toBe(200);
    expect(cancelled.body.subscription).toMatchObject({
      cancel_at_period_end: true,
      renewal_debit: 'stopped',
    });
    expect((await paymentsOf(sub.id)).find((p) => p.id === pending.id)!.status).toBe('cancelled');
    // even if the provider reported it paid later, nothing renews: the money is refunded
    settleFakePayment(pending.provider_payment_id, 'paid');
    const refunds = fakeProviderControl.refunds.length;
    const res = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'payment.captured',
      payment_id: pending.provider_payment_id,
    });
    expect(res.body.outcome).toBe('refunded');
    expect((await subscriptionOf(t.tenantId)).current_period_end.getTime()).toBe(
      sub.current_period_end.getTime(),
    );
    expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
  });

  it('3: a debit that can no longer be stopped is refunded in full with a credit note; the period does not move', async () => {
    const t = await routedOrg('rv-cancel-refund');
    const [a] = await routedProviders();
    expect((await t.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
    const sub = await subscriptionOf(t.tenantId);
    fakeProviderControl.charge = 'pending';
    fakeProviderControl.chargeCancel = 'not_cancellable';
    await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
      only: [sub.id],
    });
    const pending = (await paymentsOf(sub.id)).find((p) => p.status === 'pending')!;
    const cancelled = await t.admin.post('/v1/plan/subscription/cancel');
    expect(cancelled.status, cancelled.raw).toBe(200);
    expect(cancelled.body.subscription.renewal_debit).toBe('refund_when_debited');
    settleFakePayment(pending.provider_payment_id, 'paid');
    const refunds = fakeProviderControl.refunds.length;
    const res = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'payment.captured',
      payment_id: pending.provider_payment_id,
    });
    expect(res.body.outcome).toBe('refunded');
    const after = await subscriptionOf(t.tenantId);
    expect(after.current_period_end.getTime()).toBe(sub.current_period_end.getTime());
    expect(after.cancel_at_period_end).toBe(true);
    expect(fakeProviderControl.refunds.length).toBe(refunds + 1);
    const pay = (await paymentsOf(sub.id)).find((p) => p.id === pending.id)!;
    expect(pay).toMatchObject({ status: 'paid', refunded: pay.total });
    const docs = await ownerSql(
      `select kind, amount_total::int as total from identity.billing_invoice where payment_id = $1 order by created_at`,
      [pending.id],
    );
    expect(docs.rows.map((r) => r.kind)).toEqual(['invoice', 'credit_note']);
    expect((await t.admin.get('/v1/plan')).body.subscription.renewal_debit).toBe('refunded');
  });

  // ----------------------------------------------------------- 4. a superseded attempt's order

  it('4: the order of a superseded attempt is still matched; a second payment of the same renewal is refunded', async () => {
    const t = await routedOrg('rv-switch');
    const [a, b] = await routedProviders();
    expect((await t.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
    const sub = await subscriptionOf(t.tenantId);
    expect(sub.provider_id).toBe(a!.id);
    // the mandate stopped: the renewal waits for the customer's approval
    await ownerSql(`update identity.payment_mandate set status = 'cancelled' where id = $1`, [
      sub.mandate_id,
    ]);
    await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
      only: [sub.id],
    });
    fakeProviderControl.checkout = 'browser';
    const viaA = await t.admin.post('/v1/plan/subscription/approve-renewal', {});
    expect(viaA.status, viaA.raw).toBe(200);
    const viaB = await t.admin.post('/v1/plan/subscription/approve-renewal', {
      provider_id: b!.id,
    });
    expect(viaB.status, viaB.raw).toBe(200);
    expect(viaB.body.checkout.provider_id).toBe(b!.id);
    // the customer had paid A's page after all: A's order is matched, the renewal is paid through A
    const paidA = fakeProviderControl.payByOrder(viaA.body.checkout.order_id);
    const res = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'payment.captured',
      payment_id: paidA,
      order_id: viaA.body.checkout.order_id,
    });
    expect(res.body.outcome).toBe('paid');
    const renewed = await subscriptionOf(t.tenantId);
    expect(renewed.current_period_start.getTime()).toBe(sub.current_period_end.getTime());
    expect(renewed.provider_id).toBe(a!.id);
    // then B's page is paid too: the same renewal paid twice, the second is refunded in full (never lost)
    const paidB = fakeProviderControl.payByOrder(viaB.body.checkout.order_id);
    const refunds = fakeProviderControl.refunds.length;
    const second = await hook(b!.id, b!.webhookSecret, {
      id: evt(),
      event: 'payment.captured',
      payment_id: paidB,
      order_id: viaB.body.checkout.order_id,
    });
    expect(second.body.outcome).toBe('refunded');
    expect(fakeProviderControl.refunds.slice(refunds)).toEqual([
      expect.objectContaining({ providerPaymentId: paidB }),
    ]);
    expect((await subscriptionOf(t.tenantId)).current_period_end.getTime()).toBe(
      renewed.current_period_end.getTime(),
    );
  });

  // ------------------------------------------------------------ 5. a late mandate event

  it('5: a late "active" mandate event never revives a cancelled mandate', async () => {
    const t = await routedOrg('rv-mandate');
    const [a] = await routedProviders();
    expect((await t.admin.post('/v1/plan/checkout', { plan: 'starter' })).status).toBe(200);
    const sub = await subscriptionOf(t.tenantId);
    const token = (
      await ownerSql(`select provider_token_id from identity.payment_mandate where id = $1`, [
        sub.mandate_id,
      ])
    ).rows[0].provider_token_id as string;
    const cancel = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'mandate.cancelled',
      token_id: token,
    });
    expect(cancel.body.outcome).toBe('mandate_cancelled');
    const revive = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'mandate.confirmed',
      token_id: token,
    });
    expect(revive.status).toBe(200);
    expect(revive.body.outcome).not.toBe('mandate_active');
    const m = await ownerSql(`select status from identity.payment_mandate where id = $1`, [
      sub.mandate_id,
    ]);
    expect(m.rows[0].status).toBe('cancelled');
  });

  // ------------------------------------------------------------ 6. the mode of a provider

  it("6: changing a provider's mode needs the authenticator code, resets the test and disables it", async () => {
    const { op, creds } = await operator();
    const added = await op.post('/v1/operator/payment-providers', {
      kind: 'payu',
      label: `Review mode ${uniq()}`,
      mode: 'test',
      key_id: `k${randomBytes(4).toString('hex')}`,
      secrets: { salt: randomBytes(16).toString('hex') },
      code: operatorCode(creds, 0),
    });
    expect(added.status, added.raw).toBe(201);
    ownProviders.push(added.body.id);
    await ownerSql(
      `update identity.payment_provider set status = 'enabled', last_test_ok = true, last_tested_at = now() where id = $1`,
      [added.body.id],
    );
    const without = await op.patch(`/v1/operator/payment-providers/${added.body.id}`, {
      mode: 'live',
    });
    expect(without.status, without.raw).toBe(422);
    expect(
      (await ownerSql(`select mode from identity.payment_provider where id = $1`, [added.body.id]))
        .rows[0].mode,
    ).toBe('test');
    const withCode = await op.patch(`/v1/operator/payment-providers/${added.body.id}`, {
      mode: 'live',
      code: operatorCode(creds, 1),
    });
    expect(withCode.status, withCode.raw).toBe(200);
    const row = await ownerSql(
      `select mode, status, last_test_ok from identity.payment_provider where id = $1`,
      [added.body.id],
    );
    expect(row.rows[0]).toEqual({ mode: 'live', status: 'disabled', last_test_ok: null });
    const audit = await ownerSql(
      `select detail from identity.operator_audit
        where action = 'operator.billing.provider_keys_changed' and detail->>'provider_id' = $1`,
      [added.body.id],
    );
    expect(audit.rows.at(-1)!.detail).toMatchObject({
      before: expect.objectContaining({ mode: 'test' }),
      after: expect.objectContaining({ mode: 'live' }),
    });
  });

  // ------------------------------------------------------------ 7. unpaid checkouts expire

  it('7: an unpaid checkout expires; a payment arriving after it is refunded and activates nothing', async () => {
    const t = await routedOrg('rv-expiry');
    const [a] = await routedProviders();
    fakeProviderControl.checkout = 'browser';
    const started = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    expect(started.status, started.raw).toBe(200);
    const checkout = started.body.checkout;
    // 25 hours later (BILLING_CHECKOUT_EXPIRY_HOURS 24): the sweep marks it expired
    await ownerSql(
      `update identity.billing_payment set created_at = now() - interval '25 hours' where id = $1`,
      [checkout.checkout_id],
    );
    expect(await engine.expireCheckouts(new Date())).toBeGreaterThanOrEqual(1);
    const pay = (
      await ownerSql(`select status, failure_reason from identity.billing_payment where id = $1`, [
        checkout.checkout_id,
      ])
    ).rows[0];
    expect(pay).toEqual({ status: 'cancelled', failure_reason: 'checkout expired' });
    // the old page is paid anyway (at the old price): refunded, the plan does not change
    const paid = fakeProviderControl.payByOrder(checkout.order_id);
    const refunds = fakeProviderControl.refunds.length;
    const res = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'payment.captured',
      payment_id: paid,
      order_id: checkout.order_id,
    });
    expect(res.body.outcome).toBe('refunded');
    expect(fakeProviderControl.refunds.slice(refunds)).toEqual([
      expect.objectContaining({ providerPaymentId: paid }),
    ]);
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
    // the browser's confirmation is refused too
    const confirm = await t.admin.post('/v1/plan/checkout/confirm', {
      checkout_id: checkout.checkout_id,
      provider_response: { any: 'thing' },
    });
    expect([confirm.status, confirm.body.code]).toEqual([400, 'payment-verification-failed']);
  });

  // ------------------------------------------------------------ 9. missing amounts, messages

  it('9: a "paid" report without an amount is a verification failure, never a payment', async () => {
    const t = await routedOrg('rv-noamount');
    const [a] = await routedProviders();
    fakeProviderControl.checkout = 'browser';
    const started = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    const checkout = started.body.checkout;
    const paid = fakeProviderControl.payByOrder(checkout.order_id, { amount: null });
    const res = await hook(a!.id, a!.webhookSecret, {
      id: evt(),
      event: 'payment.captured',
      payment_id: paid,
      order_id: checkout.order_id,
    });
    expect(res.body.outcome).toBe('amount_mismatch');
    expect((await t.admin.get('/v1/plan')).body.plan.key).toBe('free');
  });

  // ------------------------------------------------------------ GST (founder decision 2026-12-15)

  it('GST: a typed US billing country with an Indian card pays GST (IGST)', async () => {
    const t = await freeOrg('rv-gst-us');
    const det = await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'Kolkata Trust',
      address_line1: '1 Main St',
      city: 'Wilmington',
      postal_code: '19801',
      country: 'US',
      region: 'DE',
    });
    expect(det.status, det.raw).toBe(200);
    const res = await t.admin.post('/v1/plan/checkout', { plan: 'pro', interval: 'yearly' });
    expect(res.status, res.raw).toBe(200);
    const pay = await ownerSql(
      `select p.currency, p.amount_taxable::int as taxable, p.amount_tax::int as tax, i.supply_type, i.igst::int as igst
         from identity.billing_payment p join identity.billing_invoice i on i.payment_id = p.id and i.kind = 'invoice'
        where p.tenant_id = $1`,
      [t.tenantId],
    );
    expect(pay.rows[0]).toEqual({
      currency: 'INR',
      taxable: 10_999_000,
      tax: 1_979_820,
      supply_type: 'inter_state',
      igst: 1_979_820,
    });
  });

  it('GST: a foreign card is an export: the GST part is refunded with a credit note; renewals are charged without GST', async () => {
    const t = await freeOrg('rv-gst-foreign');
    await t.admin.put('/v1/plan/billing-details', {
      legal_name: 'Abroad Ltd',
      address_line1: '1 Main St',
      city: 'Wilmington',
      postal_code: '19801',
      country: 'US',
      region: 'DE',
    });
    fakeProviderControl.international = true;
    const refunds = fakeProviderControl.refunds.length;
    const res = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    expect(res.status, res.raw).toBe(200);
    const sub = await subscriptionOf(t.tenantId);
    const [first] = await paymentsOf(sub.id);
    // charged 3,499 + 18 % (domestic by default), the card is foreign: an export of the whole amount, the GST part back
    expect(first).toMatchObject({
      status: 'paid',
      total: 412_882,
      taxable: 412_882,
      tax: 0,
      refunded: 62_982,
    });
    expect(fakeProviderControl.refunds.slice(refunds)).toEqual([
      expect.objectContaining({ amount: 62_982 }),
    ]);
    const docs = await ownerSql(
      `select kind, supply_type, amount_total::int as total, igst::int as igst from identity.billing_invoice
        where payment_id = $1 order by created_at`,
      [first.id],
    );
    expect(docs.rows).toEqual([
      { kind: 'invoice', supply_type: 'export', total: 412_882, igst: 0 },
      { kind: 'credit_note', supply_type: 'export', total: 62_982, igst: 0 },
    ]);
    // the mandate's card is foreign: the renewal is charged without GST
    const mandate = await ownerSql(
      `select international from identity.payment_mandate where id = $1`,
      [sub.mandate_id],
    );
    expect(mandate.rows[0].international).toBe(true);
    await engine.runRenewals(new Date(sub.current_period_end.getTime() - 47 * HOUR), {
      only: [sub.id],
    });
    const renewal = (await paymentsOf(sub.id)).find((p) => p.kind === 'renewal')!;
    expect(renewal).toMatchObject({ status: 'paid', taxable: 349_900, tax: 0, total: 349_900 });
  });
});
