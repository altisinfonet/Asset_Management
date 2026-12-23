import { describe, expect, it } from 'vitest';
import { resolveEntitlements, type TenantPlanRow } from './entitlements.js';
import { planFeatureProblem, planLimitProblem } from './plan-enforcement.js';
import { MODULE_KEYS, PLAN_KEYS, PLANS } from './plans.js';

const T = '0193c1a0-0000-7000-8000-000000000001';
const NOW = new Date('2027-03-15T12:00:00Z');
const day = (s: string) => new Date(`${s}T00:00:00Z`);

const row = (over: Partial<TenantPlanRow> = {}): TenantPlanRow => ({
  plan_key: 'free',
  payment: 'none',
  asset_limit: null,
  user_limit: null,
  addons: [],
  contract_start: null,
  contract_end: null,
  grace_days: null,
  ...over,
});

/**
 * M6-BILL-02 / M6-BILL-04 (ED-77): the plan definitions and the one rule that turns a plan row into entitlements.
 * The parity matrix: the same plan reached through each source (a card checkout, an operator's invoiced plan, a Free
 * sign-up) gives exactly the same modules, features and limits; only `payment` differs.
 */
describe('plans and entitlements (ED-77)', () => {
  it('the plan table follows the plan docs (8.2): asset limits, unlimited users, Free 25 licences, API rates', () => {
    expect(PLANS.free.limits).toEqual({ assets: 250, users: null, licenses: 25 });
    expect(PLANS.starter.limits).toEqual({ assets: 500, users: null, licenses: null });
    expect(PLANS.pro.limits).toEqual({ assets: 2500, users: null, licenses: null });
    expect(PLANS.enterprise.limits.assets).toBe(10000);
    expect(PLAN_KEYS).toEqual(['free', 'starter', 'pro', 'enterprise']);
    expect(
      [PLANS.free, PLANS.starter, PLANS.pro, PLANS.enterprise].map((p) => p.apiRequestsPerMinute),
    ).toEqual([60, 120, 600, null]);
    // only Enterprise is agreed with us (the billing page says Contact us)
    expect(PLAN_KEYS.filter((k) => PLANS[k].byAgreement)).toEqual(['enterprise']);
    // every module on every plan (no add-ons for core asset tracking; API and webhooks on every tier)
    for (const key of PLAN_KEYS) {
      expect(Object.values(PLANS[key].modules).every(Boolean), key).toBe(true);
      expect(Object.keys(PLANS[key].modules).sort()).toEqual([...MODULE_KEYS].sort());
    }
    // location scoping from Starter; SAML: Enterprise, or the add-on on Pro
    expect(PLANS.free.features.location_scoping).toBe(false);
    expect(PLANS.starter.features.location_scoping).toBe(true);
    expect(PLANS.pro.features.saml).toBe(false);
    expect(PLANS.pro.addonsAllowed).toEqual(['saml']);
    expect(PLANS.enterprise.features.saml).toBe(true);
    // Slack and Microsoft Teams alerts from Starter (ED-108)
    expect(PLANS.free.features.chat_alerts).toBe(false);
    expect(PLANS.starter.features.chat_alerts).toBe(true);
    expect(PLANS.pro.features.chat_alerts).toBe(true);
    expect(PLANS.enterprise.features.chat_alerts).toBe(true);
    expect(PLANS.free.includes).not.toContain('Slack and Microsoft Teams alerts');
    for (const key of ['starter', 'pro', 'enterprise'] as const) {
      expect(PLANS[key].includes, key).toContain('Slack and Microsoft Teams alerts');
    }
    // prices are the founder's decision (F-23): none is set, none is shown
    for (const key of PLAN_KEYS) expect(PLANS[key].price, key).toBeNull();
  });

  it('an organisation without a plan row is on Free: no exemption (founder decision 2026-12-09)', () => {
    const e = resolveEntitlements(T, null, NOW, 14);
    expect(e.plan).toEqual({ key: 'free', name: 'Free' });
    expect(e.hasPlanRow).toBe(false);
    expect(e.limits).toEqual({ assets: 250, users: null, licenses: 25 });
    expect(e.features).toEqual({ location_scoping: false, saml: false, chat_alerts: false });
    expect(e.apiRequestsPerMinute).toBe(60);
  });

  describe('parity matrix (M6-BILL-04): the same plan from every source gives the same entitlements', () => {
    const sources = {
      card: (plan: string) =>
        row({ plan_key: plan, payment: 'card', contract_start: day('2027-01-01') }),
      invoiced: (plan: string) =>
        row({
          plan_key: plan,
          payment: 'invoiced',
          contract_start: day('2027-01-01'),
          contract_end: day('2027-12-31'),
        }),
      none: (plan: string) => row({ plan_key: plan, payment: 'none' }),
    };
    for (const plan of ['free', 'starter', 'pro', 'enterprise'] as const) {
      it(`${plan}`, () => {
        const results = Object.entries(sources).map(([source, make]) => {
          const e = resolveEntitlements(T, make(plan), NOW, 14);
          return {
            source,
            plan: e.plan,
            modules: e.modules,
            features: e.features,
            limits: e.limits,
            api: e.apiRequestsPerMinute,
            lapsed: e.lapsed,
          };
        });
        const [first, ...rest] = results.map(({ source: _source, ...r }) => r);
        for (const other of rest) expect(other).toEqual(first);
        expect(first!.plan.key).toBe(plan);
        expect(first!.limits).toEqual(PLANS[plan].limits);
      });
    }
  });

  it('operator overrides replace the plan limits; add-ons widen the features only where the plan takes them', () => {
    const pro = resolveEntitlements(
      T,
      row({
        plan_key: 'pro',
        payment: 'invoiced',
        asset_limit: 4000,
        user_limit: 50,
        addons: ['saml'],
      }),
      NOW,
      14,
    );
    expect(pro.limits).toEqual({ assets: 4000, users: 50, licenses: null });
    expect(pro.features.saml).toBe(true);
    expect(pro.addons).toEqual(['saml']);
    const free = resolveEntitlements(T, row({ addons: ['saml'] }), NOW, 14);
    expect(free.features.saml).toBe(false);
    expect(free.addons).toEqual([]);
  });

  it('a contract: in force through its end day, then the grace, then the Free limits (overrides dropped)', () => {
    const pro = (end: string, grace: number | null = null) =>
      row({
        plan_key: 'pro',
        payment: 'invoiced',
        asset_limit: 4000,
        contract_start: day('2026-03-01'),
        contract_end: day(end),
        grace_days: grace,
      });
    // ends today (inclusive): still in force, no grace yet
    const today = resolveEntitlements(T, pro('2027-03-15'), NOW, 14);
    expect([today.plan.key, today.inGrace, today.lapsed]).toEqual(['pro', false, false]);
    expect(today.contract).toEqual({
      start: '2026-03-01',
      end: '2027-03-15',
      graceEndsOn: '2027-03-29',
    });
    // ended yesterday: the grace runs, the plan and its overrides still apply
    const grace = resolveEntitlements(T, pro('2027-03-14'), NOW, 14);
    expect([grace.plan.key, grace.inGrace, grace.lapsed, grace.limits.assets]).toEqual([
      'pro',
      true,
      false,
      4000,
    ]);
    // ended 15 days ago with 14 days of grace: Free
    const lapsed = resolveEntitlements(T, pro('2027-02-28'), NOW, 14);
    expect(lapsed.lapsed).toBe(true);
    expect(lapsed.plan.key).toBe('free');
    expect(lapsed.configuredPlan.key).toBe('pro');
    expect(lapsed.limits).toEqual(PLANS.free.limits);
    expect(lapsed.features).toEqual(PLANS.free.features);
    // the organisation's own grace wins over the default
    expect(resolveEntitlements(T, pro('2027-02-28', 30), NOW, 14).lapsed).toBe(false);
    expect(resolveEntitlements(T, pro('2027-03-14', 0), NOW, 14).lapsed).toBe(true);
  });

  it('the plan problems say what the plan allows and where to upgrade', () => {
    const e = resolveEntitlements(T, row(), NOW, 14);
    const p = planLimitProblem('assets', 250, 250, e);
    expect(p.code).toBe('plan-limit-reached');
    expect(p.getStatus()).toBe(403);
    expect(p.detail).toBe('Your plan allows 250 active assets. Retire assets or upgrade.');
    expect(p.extensions).toEqual({
      limit_type: 'assets',
      limit: 250,
      current: 250,
      plan: 'free',
      upgrade_url: '/settings/plan',
    });
    expect(planLimitProblem('assets', 2500, 2400, e, 300).detail).toBe(
      'Your plan allows 2,500 active assets. Retire assets or upgrade. (2,400 in use; 300 more do not fit.)',
    );
    const f = planFeatureProblem('location_scoping', e);
    expect(f.code).toBe('plan-feature');
    expect(f.detail).toBe(
      'Limiting a person to a site is not included in the Free plan. It is available on Starter and higher.',
    );
    expect(planFeatureProblem('chat_alerts', e).detail).toContain(
      'Slack and Microsoft Teams alerts is not included in the Free plan. It is available on Starter and higher.',
    );
  });
});
