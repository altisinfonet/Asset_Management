import { describe, expect, it } from 'vitest';
import { loadConfig, paymentProviderName, planReminderDays, signupEnabled } from '../config/env.js';
import { resolveEntitlements, type TenantPlanRow } from '../control-plane/index.js';
import { decideContract } from './contract-check.js';
import { createPaymentProvider, FakePaymentProvider } from './payment-provider.js';
import { planWarnings } from './plan.service.js';

const T = '0193c1a0-0000-7000-8000-000000000001';
const NOW = new Date('2027-03-15T12:00:00Z');
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const free: TenantPlanRow = {
  plan_key: 'free',
  payment: 'none',
  asset_limit: null,
  user_limit: null,
  addons: [],
  contract_start: null,
  contract_end: null,
  grace_days: null,
};

describe('billing (ED-77)', () => {
  it('warns at 90 % of a limit and at the limit (M4-LIC-02), never for an unlimited plan', () => {
    const e = resolveEntitlements(T, free, NOW, 14);
    expect(
      planWarnings(e, { active_assets: 224, users: 3, licenses: 0, storage_bytes: 0 }, NOW),
    ).toEqual([]);
    expect(
      planWarnings(e, { active_assets: 225, users: 3, licenses: 23, storage_bytes: 0 }, NOW),
    ).toEqual(['assets_near_limit', 'licenses_near_limit']);
    expect(
      planWarnings(e, { active_assets: 250, users: 3, licenses: 25, storage_bytes: 0 }, NOW),
    ).toEqual(['assets_at_limit', 'licenses_at_limit']);
    const unlimited = resolveEntitlements(
      T,
      { ...free, plan_key: 'enterprise', payment: 'invoiced', asset_limit: null },
      NOW,
      14,
    );
    // Enterprise by agreement has an asset limit (10,000); only the users are unlimited
    expect(unlimited.limits.users).toBeNull();
    expect(
      planWarnings(
        unlimited,
        { active_assets: 100, users: 900, licenses: 900, storage_bytes: 0 },
        NOW,
      ),
    ).toEqual([]);
  });

  it('warns 30 days before a contract ends, then in the grace, then lapsed', () => {
    const pro = (end: string): TenantPlanRow => ({
      ...free,
      plan_key: 'pro',
      payment: 'invoiced',
      contract_end: day(end),
    });
    const usage = { active_assets: 10, users: 1, licenses: 0, storage_bytes: 0 };
    const at = (end: string) => planWarnings(resolveEntitlements(T, pro(end), NOW, 14), usage, NOW);
    expect(at('2027-05-01')).toEqual([]);
    expect(at('2027-04-10')).toEqual(['contract_ending']);
    expect(at('2027-03-10')).toEqual(['in_grace']);
    expect(at('2027-01-01')).toEqual(['lapsed']);
  });

  it('the contract job reminds once per reminder day and records a lapse once', () => {
    const base = { grace_days: null, reminders_sent: [] as number[], lapse_recorded_at: null };
    // 40 days left: nothing
    expect(decideContract({ ...base, contract_end: day('2027-04-24') }, NOW, [30, 7], 14)).toEqual({
      remind: [],
      lapse: false,
      daysLeft: 40,
    });
    // 30 days left: the 30-day reminder
    expect(
      decideContract({ ...base, contract_end: day('2027-04-14') }, NOW, [30, 7], 14).remind,
    ).toEqual([30]);
    expect(
      decideContract({ ...base, contract_end: day('2027-04-15') }, NOW, [30, 7], 14).remind,
    ).toEqual([]);
    // already sent: nothing more until 7 days
    expect(
      decideContract(
        { ...base, contract_end: day('2027-04-14'), reminders_sent: [30] },
        NOW,
        [30, 7],
        14,
      ).remind,
    ).toEqual([]);
    // set 5 days before its end: one mail (both days marked)
    expect(decideContract({ ...base, contract_end: day('2027-03-20') }, NOW, [30, 7], 14)).toEqual({
      remind: [30, 7],
      lapse: false,
      daysLeft: 5,
    });
    // ends today: still reminded (0 days left)
    expect(
      decideContract({ ...base, contract_end: day('2027-03-15') }, NOW, [30, 7], 14).daysLeft,
    ).toBe(0);
    // ended, in the grace: no reminder, no lapse
    expect(
      decideContract({ ...base, contract_end: day('2027-03-10') }, NOW, [30, 7], 14),
    ).toMatchObject({
      remind: [],
      lapse: false,
    });
    // grace over: the lapse, once
    expect(
      decideContract({ ...base, contract_end: day('2027-02-28') }, NOW, [30, 7], 14).lapse,
    ).toBe(true);
    expect(
      decideContract(
        { ...base, contract_end: day('2027-02-28'), lapse_recorded_at: NOW },
        NOW,
        [30, 7],
        14,
      ).lapse,
    ).toBe(false);
  });

  it('sign-up and the fake payment provider are on outside production, off in it; fake is refused there', () => {
    const base = {
      DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
      IDENTITY_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
    };
    const dev = loadConfig({ ...base, NODE_ENV: 'development' });
    expect([signupEnabled(dev), paymentProviderName(dev)]).toEqual([true, 'fake']);
    expect(createPaymentProvider(dev)).toBeInstanceOf(FakePaymentProvider);
    const prod = loadConfig({
      ...base,
      NODE_ENV: 'production',
      MASTER_KEY: 'x'.repeat(44),
      SESSION_COOKIE_SECURE: 'true',
    });
    expect([signupEnabled(prod), paymentProviderName(prod)]).toEqual([false, 'none']);
    expect(createPaymentProvider(prod).available).toBe(false);
    expect(signupEnabled({ ...prod, SIGNUP_ENABLED: true })).toBe(true);
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        MASTER_KEY: 'x'.repeat(44),
        PAYMENT_PROVIDER: 'fake',
      }),
    ).toThrow(/PAYMENT_PROVIDER/);
    expect(planReminderDays({ PLAN_REMINDER_DAYS: '7,30,7' })).toEqual([30, 7]);
  });
});
