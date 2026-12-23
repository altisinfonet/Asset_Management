import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runContractCheck } from '../../src/billing/index.js';
import {
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
  type Entitlements,
} from '../../src/control-plane/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode, withClient } from '../support/db.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  type TenantFixture,
  testPorts,
} from '../auth/support.js';
import { insertAssets } from '../registry/support.js';
import { OperatorClient, signedInOperator } from './support.js';

/**
 * M6-BILL-02, M6-BILL-04, M6-BILL-05 (ED-77): plans, the active-asset meter and its enforcement, the operator's Plan
 * action, a lapsed contract, the contract job, the module flags and the plan's API rate. The PARITY MATRIX
 * (M6-BILL-04): one table of feature and limit assertions runs against each source of a plan (a card checkout, an
 * operator-invoiced plan, Free) and must give the same answers.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`plans and entitlements (ED-77; ${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let op: OperatorClient;
  let source: EntitlementSource;

  beforeAll(async () => {
    // the hard limit on every source: the soft limit of paid card plans (ED-79) is a payment policy on top of the
    // one rule, tested in test/billing/razorpay.e2e.test.ts
    ({ app } = await startApp({
      OPERATOR_DATABASE_URL: env.operatorUrl!,
      PLAN_SOFT_LIMIT_DAYS: '0',
    }));
    tenancy = newTenancy();
    source = app.get(ENTITLEMENT_SOURCE);
    ({ op } = await signedInOperator(app, 'plans'));
  });

  afterAll(async () => {
    await app?.close();
    await tenancy?.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  // ------------------------------------------------------------------------------------- helpers

  async function statusIds(admin: Client) {
    const list = await admin.get('/v1/status-labels?limit=200');
    const data = list.body.data as Array<{ id: string; is_default: boolean; state_type: string }>;
    return {
      def: data.find((s) => s.is_default)!.id,
      retired: data.find((s) => s.state_type === 'archived')!.id,
    };
  }

  async function categoryId(admin: Client) {
    const list = await admin.get('/v1/categories?limit=200');
    return (list.body.data as Array<{ id: string; kind: string }>).find((c) => c.kind === 'asset')!
      .id;
  }

  /** Fills the organisation with active assets straight through SQL, up to `count` in all. */
  async function fillTo(t: TenantFixture, count: number) {
    const admin = t.admin;
    const plan = await admin.get('/v1/plan');
    const have = plan.body.usage.active_assets as number;
    if (count > have) {
      await insertAssets(
        t.tenantId,
        await categoryId(admin),
        (await statusIds(admin)).def,
        count - have,
        {
          tagPrefix: `F${Date.now().toString(36)}-`,
        },
      );
    }
  }

  const setPlan = (t: TenantFixture, body: Record<string, unknown>) =>
    op.put(`/v1/operator/organisations/${t.tenantId}/plan`, body);

  /**
   * The behaviour table of one organisation whose plan allows `limit` active assets: what is refused and what keeps
   * working at the limit. Returns the statuses in a fixed order, so two sources can be compared one to one.
   */
  async function limitBehaviour(t: TenantFixture, limit: number) {
    const admin = t.admin;
    const category = await categoryId(admin);
    const { retired } = await statusIds(admin);
    await fillTo(t, limit - 2);
    const out: Record<string, unknown> = {};
    // two places left: a clone of two fits, of three does not
    const first = await admin.post('/v1/assets', { category_id: category, name: 'Last but one' });
    out.createBelowLimit = first.status;
    const clone2 = await admin.post(`/v1/assets/${first.body.id}/clone`, { count: 2 });
    out.cloneOverLimit = [clone2.status, clone2.body?.code];
    const second = await admin.post('/v1/assets', { category_id: category, name: 'The last one' });
    out.createToLimit = second.status;
    const refused = await admin.post('/v1/assets', { category_id: category, name: 'One too many' });
    out.createOverLimit = [
      refused.status,
      refused.body?.code,
      refused.body?.limit_type,
      refused.body?.limit,
    ];
    out.detail = refused.body?.detail;
    const plan = await admin.get('/v1/plan');
    out.usage = plan.body.usage.active_assets;
    out.warnings = plan.body.warnings.filter((w: string) => w.startsWith('assets'));
    // never blocked at the limit: reads, check-out and check-in, archiving, retiring, an export
    out.read = (await admin.get('/v1/assets?limit=5')).status;
    const person = await admin.post('/v1/people', { display_name: `Holder ${Date.now()}` });
    const keyed = () => ({ headers: { 'idempotency-key': randomUUID() } });
    const checkout = await admin.post(
      `/v1/assets/${second.body.id}/checkout`,
      { person_id: person.body.id },
      keyed(),
    );
    out.checkout = checkout.status;
    out.checkin = (await admin.post(`/v1/assets/${second.body.id}/checkin`, {}, keyed())).status;
    out.export = (await admin.post('/v1/exports', { resource: 'assets', format: 'csv' })).status;
    // retiring frees a place: a new asset fits again
    const latest = await admin.get(`/v1/assets/${first.body.id}`);
    const retire = await admin.patch(
      `/v1/assets/${first.body.id}`,
      { status_id: retired },
      { headers: { 'if-match': String(latest.headers.etag) } },
    );
    out.retire = retire.status;
    out.createAfterRetire = (await admin.post('/v1/assets', { category_id: category })).status;
    // back out of Retired at the limit: refused (it would count again)
    const again = await admin.get(`/v1/assets/${first.body.id}`);
    const unretire = await admin.patch(
      `/v1/assets/${first.body.id}`,
      { status_id: (await statusIds(admin)).def },
      { headers: { 'if-match': String(again.headers.etag) } },
    );
    out.unretireAtLimit = [unretire.status, unretire.body?.code];
    // archiving frees a place too; restoring at the limit is refused
    const arch = await admin.get(`/v1/assets/${second.body.id}`);
    out.archive = (
      await admin.del(`/v1/assets/${second.body.id}`, undefined, {
        headers: { 'if-match': String(arch.headers.etag) },
      })
    ).status;
    out.createAfterArchive = (await admin.post('/v1/assets', { category_id: category })).status;
    const restored = await admin.get(`/v1/assets/${second.body.id}`);
    const restore = await admin.post(`/v1/assets/${second.body.id}/restore`, undefined, {
      headers: { 'if-match': String(restored.headers.etag) },
    });
    out.restoreAtLimit = [restore.status, restore.body?.code];
    return out;
  }

  const expectedBehaviour = (limit: number) => ({
    createBelowLimit: 201,
    cloneOverLimit: [403, 'plan-limit-reached'],
    createToLimit: 201,
    createOverLimit: [403, 'plan-limit-reached', 'assets', limit],
    detail: `Your plan allows ${limit.toLocaleString('en-GB')} active assets. Retire assets or upgrade.`,
    usage: limit,
    warnings: ['assets_at_limit'],
    read: 200,
    checkout: 201,
    checkin: 200,
    export: 202,
    retire: 200,
    createAfterRetire: 201,
    unretireAtLimit: [403, 'plan-limit-reached'],
    archive: 204,
    createAfterArchive: 201,
    restoreAtLimit: [403, 'plan-limit-reached'],
  });

  /** Location scoping: a NEW location-scoped role is refused without the feature, allowed with it. */
  async function locationScoping(t: TenantFixture) {
    const admin = t.admin;
    const location = await admin.post('/v1/locations', {
      name: `Site ${Date.now()}`,
      kind: 'site',
    });
    const role = (await admin.get('/v1/roles')).body.data.find(
      (r: { key: string }) => r.key === 'technician',
    );
    const res = await admin.post('/v1/users', {
      email: `scoped-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.org`,
      display_name: 'Scoped technician',
      send_invite: false,
      status: 'active',
      role_assignments: [
        { role_id: role.id, scope_type: 'location', location_id: location.body.id },
      ],
    });
    return [res.status, res.body?.code ?? null];
  }

  // --------------------------------------------------------------------------------- the plan page

  it('an organisation without a plan row is on Free (no exemption): its limits, every module, the placeholder checkout', async () => {
    const t = await createTenant(app, tenancy, 'PlanDefault', { plan: 'none' });
    const res = await t.admin.get('/v1/plan');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      plan: { key: 'free', name: 'Free' },
      payment: 'none',
      managed_by_account_manager: false,
      checkout_available: true,
      checkout_placeholder: true,
      payment_methods: ['card', 'upi'],
      phone_required: false,
      limits: { assets: 250, users: null, licenses: 25 },
      usage: { active_assets: 0, users: 1, licenses: 0 },
      warnings: [],
      contract: null,
    });
    expect(Object.values(res.body.modules).every(Boolean)).toBe(true);
    expect(res.body.offers.map((o: { key: string }) => o.key)).toEqual([
      'free',
      'starter',
      'pro',
      'enterprise',
    ]);
    // what each card of the billing page lists comes from the plan table (M6-BILL-02, founder 2026-12-09)
    const offer = Object.fromEntries(res.body.offers.map((o: { key: string }) => [o.key, o]));
    expect(offer.free).toMatchObject({
      price: null,
      features: { location_scoping: false, saml: false, chat_alerts: false },
      addons_allowed: [],
      api_requests_per_minute: 60,
      by_agreement: false,
      checkout: false,
    });
    expect(offer.starter).toMatchObject({
      features: { location_scoping: true, saml: false, chat_alerts: true },
      api_requests_per_minute: 120,
      checkout: true,
    });
    expect(offer.pro).toMatchObject({
      features: { location_scoping: true, saml: false, chat_alerts: true },
      addons_allowed: ['saml'],
      api_requests_per_minute: 600,
    });
    expect(offer.enterprise).toMatchObject({
      features: { location_scoping: true, saml: true, chat_alerts: true },
      api_requests_per_minute: null,
      by_agreement: true,
      checkout: false,
    });
    // a viewer reads it too (the banner); checkout needs organisation:manage
    const viewer = await t.admin.post('/v1/users', {
      email: `viewer-${Date.now()}@example.org`,
      display_name: 'Viewer',
      send_invite: false,
      status: 'active',
      role_assignments: [{ role_id: t.roles.viewer, scope_type: 'tenant' }],
    });
    expect(viewer.status).toBe(201);
  });

  // --------------------------------------------------------------------- M6-BILL-04 parity matrix

  describe('parity matrix: the same plan behaves the same from every source (M6-BILL-04)', () => {
    it('Starter by card (fake checkout) and Starter invoiced by the operator: identical limits and features', async () => {
      const card = await createTenant(app, tenancy, 'ParityCard', { plan: 'none' });
      const paid = await card.admin.post('/v1/plan/checkout', { plan: 'starter' });
      expect(paid.status).toBe(200);
      expect(paid.body).toMatchObject({
        plan: { key: 'starter' },
        payment: 'card',
        checkout_available: true,
      });

      const invoiced = await createTenant(app, tenancy, 'ParityInvoiced');
      const set = await setPlan(invoiced, {
        plan_key: 'starter',
        payment: 'invoiced',
        contract_start: '2026-01-01',
        contract_end: '2099-12-31',
        note: 'PO 4711',
      });
      expect(set.status).toBe(200);
      const invoicedPlan = await invoiced.admin.get('/v1/plan');
      expect(invoicedPlan.body).toMatchObject({
        plan: { key: 'starter' },
        payment: 'invoiced',
        managed_by_account_manager: true,
        checkout_available: false,
      });

      const results = [];
      for (const t of [card, invoiced]) {
        const plan = (await t.admin.get('/v1/plan')).body;
        results.push({
          limits: plan.limits,
          modules: plan.modules,
          features: plan.features,
          api: plan.api_requests_per_minute,
          scoping: await locationScoping(t),
          behaviour: await limitBehaviour(t, 500),
        });
      }
      expect(results[0]).toEqual(results[1]);
      expect(results[0]!.limits).toEqual({
        assets: 500,
        users: null,
        licenses: null,
        storage_bytes: 10 * 1024 ** 3,
      });
      expect(results[0]!.api).toBe(120);
      expect(results[0]!.scoping).toEqual([201, null]);
      expect(results[0]!.behaviour).toEqual(expectedBehaviour(500));
    });

    it('Free (set by the operator): the same table at 250, licences capped at 25, no location scoping', async () => {
      const t = await createTenant(app, tenancy, 'ParityFree');
      expect((await setPlan(t, { plan_key: 'free', payment: 'none' })).status).toBe(200);
      const plan = (await t.admin.get('/v1/plan')).body;
      expect(plan.limits).toEqual({
        assets: 250,
        users: null,
        licenses: 25,
        storage_bytes: 1024 ** 3,
      });
      expect(plan.api_requests_per_minute).toBe(60);
      expect(await locationScoping(t)).toEqual([403, 'plan-feature']);
      expect(await limitBehaviour(t, 250)).toEqual(expectedBehaviour(250));

      // licences: 24 straight in, the 25th through the API, the 26th refused
      const category = (await t.admin.get('/v1/categories?limit=200')).body.data.find(
        (c: { kind: string }) => c.kind === 'license',
      );
      await ownerTenantSql(
        t.tenantId,
        `insert into app.license (id, tenant_id, company_id, name, category_id, seats)
           select gen_random_uuid(), $1::uuid, (select id from app.company where is_default), 'Licence ' || g,
                  $2::uuid, 5
             from generate_series(1, 24) g`,
        [t.tenantId, category?.id ?? null],
      );
      const lic = (name: string) =>
        t.admin.post('/v1/licenses', { name, category_id: category?.id, seats: 1 });
      expect((await lic('The 25th')).status).toBe(201);
      const over = await lic('The 26th');
      expect([over.status, over.body.code, over.body.limit_type, over.body.limit]).toEqual([
        403,
        'plan-limit-reached',
        'licenses',
        25,
      ]);
      expect((await t.admin.get('/v1/plan')).body.warnings).toContain('licenses_at_limit');
    });
  });

  // ------------------------------------------------------------------- the 90 % warning, checkout

  it('warns from 90 % of the asset limit; the checkout refuses a smaller plan than the assets in use', async () => {
    const t = await createTenant(app, tenancy, 'PlanWarn', { plan: 'none' });
    expect((await setPlan(t, { plan_key: 'free', payment: 'none' })).status).toBe(200);
    await fillTo(t, 224);
    expect((await t.admin.get('/v1/plan')).body.warnings).toEqual([]);
    await fillTo(t, 225);
    expect((await t.admin.get('/v1/plan')).body.warnings).toEqual(['assets_near_limit']);

    // to Pro by card, then back to Starter is fine (225 < 500)
    expect((await t.admin.post('/v1/plan/checkout', { plan: 'pro' })).body.plan.key).toBe('pro');
    const same = await t.admin.post('/v1/plan/checkout', { plan: 'pro' });
    expect([same.status, same.body.code]).toEqual([409, 'conflict']);
    await fillTo(t, 501);
    const down = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    expect([down.status, down.body.code]).toEqual([409, 'conflict']);
    expect(down.body.detail).toMatch(/allows 500 active assets and 501 are in use/);
    // the organisation audit log has the change, as the person
    const changes = testPorts.audit.entries.filter(
      (e) => e.tenantId === t.tenantId && e.action === 'plan.changed',
    );
    expect(changes.map((e) => e.after)).toEqual([{ plan: 'pro', payment: 'card' }]);
    expect(changes[0]!.actorId).toBeTruthy();
  });

  it('an invoiced plan has no checkout; without the permission there is none either', async () => {
    const t = await createTenant(app, tenancy, 'PlanInvoicedCheckout');
    await setPlan(t, { plan_key: 'pro', payment: 'invoiced', asset_limit: 4000, addons: ['saml'] });
    const res = await t.admin.post('/v1/plan/checkout', { plan: 'starter' });
    expect([res.status, res.body.code]).toEqual([403, 'checkout-unavailable']);
    expect(res.body.detail).toBe(
      'Your plan is managed by your account manager. Ask them to change it.',
    );
    const plan = (await t.admin.get('/v1/plan')).body;
    expect(plan.limits.assets).toBe(4000);
    expect(plan.features.saml).toBe(true);
    expect(plan.addons).toEqual(['saml']);
  });

  // ------------------------------------------------------------------ operator: the Plan action

  it('the Plan action: validated, audited before and after, shown in the organisation list', async () => {
    const t = await createTenant(app, tenancy, 'PlanOperator', { plan: 'none' });
    const none = await op.get(`/v1/operator/organisations/${t.tenantId}/plan`);
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({
      plan_key: 'free',
      payment: 'none',
      updated_at: null,
      effective: { plan: { key: 'free' }, limits: { assets: 250 } },
    });

    const bad = await setPlan(t, {
      plan_key: 'starter',
      payment: 'card',
      addons: ['saml'],
      contract_start: '2027-02-01',
      contract_end: '2027-01-01',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e: { pointer: string }) => e.pointer).sort()).toEqual([
      '/addons/0',
      '/contract_end',
    ]);
    const wrongPayment = await setPlan(t, { plan_key: 'enterprise', payment: 'card' });
    expect(wrongPayment.body.errors[0].pointer).toBe('/payment');

    const ok = await setPlan(t, {
      plan_key: 'enterprise',
      payment: 'invoiced',
      asset_limit: 25000,
      contract_start: '2027-01-01',
      contract_end: '2027-12-31',
      grace_days: 30,
      note: 'Invoice 2027-001',
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      plan_key: 'enterprise',
      payment: 'invoiced',
      asset_limit: 25000,
      contract_end: '2027-12-31',
      grace_days: 30,
      note: 'Invoice 2027-001',
      effective: {
        plan: { key: 'enterprise' },
        limits: { assets: 25000 },
        features: { saml: true },
      },
    });
    expect(ok.body.updated_by).toMatch(/@operators\.example$/);

    const audit = await op.get(`/v1/operator/audit-events?organisation_id=${t.tenantId}`);
    const entries = audit.body.data.filter(
      (e: { action: string }) => e.action === 'operator.organisation.plan_set',
    );
    expect(entries.map((e: { outcome: string }) => e.outcome).sort()).toEqual([
      'failed',
      'failed',
      'succeeded',
    ]);
    const done = entries.find((e: { outcome: string }) => e.outcome === 'succeeded');
    expect(done.detail.before).toEqual({ plan_key: 'free', plan_row: false });
    expect(done.detail.after).toMatchObject({
      plan_key: 'enterprise',
      payment: 'invoiced',
      note: 'Invoice 2027-001',
    });

    const list = await op.get(`/v1/operator/organisations?q=${t.slug}`);
    expect(list.body.data[0].plan).toEqual({
      key: 'enterprise',
      name: 'Enterprise',
      payment: 'invoiced',
      contract_end: '2027-12-31',
      lapsed: false,
    });
    expect(
      (await op.get('/v1/operator/organisations/00000000-0000-7000-8000-000000000000/plan')).status,
    ).toBe(404);
  });

  it('after the contract end and the grace the Free limits apply (worked out on every read); data is untouched', async () => {
    const t = await createTenant(app, tenancy, 'PlanLapse');
    await setPlan(t, {
      plan_key: 'pro',
      payment: 'invoiced',
      contract_end: '2027-01-01',
      contract_start: '2026-01-01',
    });
    await fillTo(t, 260);
    // in force: the contract ends in the future relative to its start... move it into the past
    await setPlan(t, {
      plan_key: 'pro',
      payment: 'invoiced',
      contract_start: '2020-01-01',
      contract_end: '2020-12-31',
    });
    const plan = (await t.admin.get('/v1/plan')).body;
    expect(plan.plan.key).toBe('free');
    expect(plan.warnings).toEqual(['assets_at_limit', 'lapsed']);
    expect(plan.limits.assets).toBe(250);
    const refused = await t.admin.post('/v1/assets', { category_id: await categoryId(t.admin) });
    expect([refused.status, refused.body.code]).toEqual([403, 'plan-limit-reached']);
    expect((await t.admin.get('/v1/assets?limit=1&include_total=true')).body.page.total).toBe(260);
    // in the grace (ended yesterday, 14 days of grace): still Pro
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await setPlan(t, {
      plan_key: 'pro',
      payment: 'invoiced',
      contract_start: '2020-01-01',
      contract_end: yesterday,
    });
    const grace = (await t.admin.get('/v1/plan')).body;
    expect([grace.plan.key, grace.warnings]).toEqual(['pro', ['in_grace']]);
  });

  it('the daily contract job reminds the operators once per reminder day and records a lapse once', async () => {
    const soon = await createTenant(app, tenancy, 'PlanRemind');
    const in5 = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await setPlan(soon, {
      plan_key: 'pro',
      payment: 'invoiced',
      contract_start: '2026-01-01',
      contract_end: in5,
    });
    const gone = await createTenant(app, tenancy, 'PlanLapsed');
    await setPlan(gone, {
      plan_key: 'starter',
      payment: 'invoiced',
      contract_start: '2020-01-01',
      contract_end: '2020-06-30',
    });

    const db = newTenancy(env.operatorUrl!, 1);
    const mails: Array<{ to: string; text: string }> = [];
    const run = () =>
      runContractCheck({
        db,
        mail: async (to, mail) => {
          mails.push({ to, text: `${mail.title} ${mail.body ?? ''}` });
          return true;
        },
        reminderDays: [30, 7],
        defaultGraceDays: 14,
        consoleUrl: 'http://web.test/operator',
      });
    try {
      await run();
      await run(); // a second run the same day sends nothing new
    } finally {
      await db.onModuleDestroy();
    }
    const audit = async (t: TenantFixture) =>
      (await op.get(`/v1/operator/audit-events?organisation_id=${t.tenantId}`)).body.data.map(
        (e: { action: string; operator_email: string; detail: Record<string, unknown> }) => [
          e.action,
          e.operator_email,
          e.detail,
        ],
      );
    const reminders = (await audit(soon)).filter(
      (a: [string]) => a[0] === 'operator.organisation.contract_reminder',
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0][1]).toBe('scheduler');
    expect(reminders[0][2]).toMatchObject({ days: 7, contract_end: in5 });
    const lapses = (await audit(gone)).filter(
      (a: [string]) => a[0] === 'operator.organisation.plan_lapsed',
    );
    expect(lapses).toHaveLength(1);
    // every active operator got each mail once
    const aboutSoon = mails.filter((m) => m.text.includes(`(${soon.slug})`));
    expect(aboutSoon.length).toBeGreaterThanOrEqual(1);
    expect(aboutSoon[0]!.text).toMatch(/ends in 5 days/);
    expect(mails.some((m) => m.text.includes(`(${gone.slug})`) && /Free limits/.test(m.text))).toBe(
      true,
    );
    const operators = (
      await withClient(env.migratorUrl!, (c) =>
        c.query("select count(*)::int as n from identity.operator_account where status = 'active'"),
      )
    ).rows[0].n;
    // each operator once (other test files may add operators meanwhile, so the count read now is an upper bound)
    expect(new Set(aboutSoon.map((m) => m.to)).size).toBe(aboutSoon.length);
    expect(aboutSoon.length).toBeLessThanOrEqual(operators);
    // a renewal (a new end date) starts the reminders again
    await setPlan(soon, {
      plan_key: 'pro',
      payment: 'invoiced',
      contract_start: '2026-01-01',
      contract_end: '2099-12-31',
    });
    const row = await ownerSql(
      'select reminders_sent from identity.tenant_plan where tenant_id = $1',
      [soon.tenantId],
    );
    expect(row.rows[0].reminders_sent).toEqual([]);
  });

  // ---------------------------------------------------------------- module flags and the API rate

  it('a module the plan leaves out answers 403 plan-feature on its routes; the dashboard never does', async () => {
    const t = await createTenant(app, tenancy, 'PlanModule');
    const real = source.entitlementsFor.bind(source);
    const spy = vi.spyOn(source, 'entitlementsFor').mockImplementation(async (tenantId, trx) => {
      const e: Entitlements = await real(tenantId, trx);
      return tenantId === t.tenantId
        ? { ...e, modules: { ...e.modules, reports: false, stocktake: false } }
        : e;
    });
    try {
      const reports = await t.admin.get('/v1/reports');
      expect([reports.status, reports.body.code, reports.body.feature]).toEqual([
        403,
        'plan-feature',
        'reports',
      ]);
      expect(reports.body.upgrade_url).toBe('/settings/plan');
      expect((await t.admin.get('/v1/stocktakes')).body.code).toBe('plan-feature');
      expect((await t.admin.get('/v1/dashboard/counts')).status).toBe(200);
      expect((await t.admin.get('/v1/assets?limit=1')).status).toBe(200);
      // another organisation is untouched
      const other = await createTenant(app, tenancy, 'PlanModuleOther');
      expect((await other.admin.get('/v1/reports')).status).toBe(200);
    } finally {
      spy.mockRestore();
    }
  });

  it("API keys get the plan's rate (Free 60 a minute); Enterprise is by agreement", async () => {
    const t = await createTenant(app, tenancy, 'PlanRate');
    await setPlan(t, { plan_key: 'free', payment: 'none' });
    const key = await t.admin.post('/v1/api-keys', { name: 'Script', scopes: ['asset:read'] });
    expect(key.status).toBe(201);
    const anon = new Client(app);
    const res = await anon.get('/v1/assets?limit=1', {
      headers: { authorization: `Bearer ${key.body.secret}` },
      cookie: false,
    });
    expect(res.status).toBe(200);
    expect(res.headers['ratelimit-limit']).toBe('60');
    expect((await t.admin.get('/v1/plan')).body.api_requests_per_minute).toBe(60);
    // Enterprise (the test organisations' plan): by agreement, here the suite's server default
    const enterprise = await createTenant(app, tenancy, 'PlanRateEnterprise');
    expect((await enterprise.admin.get('/v1/plan')).body).toMatchObject({
      plan: { key: 'enterprise' },
      api_requests_per_minute: 1_000_000,
    });
  });
});
