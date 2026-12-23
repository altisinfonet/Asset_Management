import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRICES_INR } from '@site/config';
// The API's plan table: the one place in the code that says what each plan includes (M6-BILL-02, ED-77).
import { GB, PLANS, PLAN_KEYS } from '../../../api/src/control-plane/plans';
import { formatInr, planLines, SITE_PLANS } from './plans';

describe('pricing page plans match the API plan table', () => {
  it('has the same plans in the same order', () => {
    expect(SITE_PLANS.map((p) => p.key)).toEqual([...PLAN_KEYS]);
  });

  it.each(SITE_PLANS.map((p) => [p.key, p] as const))(
    '%s: name, limits and quotas',
    (key, plan) => {
      const api = PLANS[key];
      expect(plan.name).toBe(api.name);
      expect(plan.assets).toBe(api.limits.assets);
      expect(plan.licenses).toBe(api.limits.licenses);
      expect(plan.storageGb * GB).toBe(api.quotas.storageBytes);
      expect(plan.auditRetentionMonths).toBe(api.quotas.auditRetentionMonths);
      expect(plan.apiRequestsPerMinute).toBe(api.apiRequestsPerMinute);
      expect(plan.locationScoping).toBe(api.features.location_scoping);
      expect(plan.chatAlerts).toBe(api.features.chat_alerts);
      expect(plan.saml).toBe(
        api.features.saml ? 'included' : api.addonsAllowed.includes('saml') ? 'addon' : 'no',
      );
      expect(plan.byAgreement).toBe(api.byAgreement);
    },
  );

  it.each(SITE_PLANS.map((p) => [p.key, p] as const))(
    '%s: the lines say what the billing page says',
    (key, plan) => {
      // SAML is not built yet (M6-SSO): the API's own lines say "(coming soon)", so they match word for word
      const lines = planLines(plan);
      // the API's lines for the counted limits, storage, retention and API rate appear word for word
      for (const line of PLANS[key].includes) {
        if (
          /assets|licences|GB|Audit log|API|location scoping|Slack|SAML|Named contact/.test(line)
        ) {
          expect(lines).toContain(line);
        }
      }
    },
  );
});

describe('prices', () => {
  it('are the provisional prices of plan decision 34 (docs/02_product_plan.md)', () => {
    const plan = readFileSync(
      path.resolve(import.meta.dirname, '../../../../docs/02_product_plan.md'),
      'utf8',
    );
    const decision = plan.split('\n').find((line) => line.startsWith('34. '));
    expect(decision).toBeDefined();
    expect(decision).toContain(
      `Starter ${formatInr(PRICES_INR.starter.monthly)} a month or ${formatInr(PRICES_INR.starter.yearly)} a year`,
    );
    expect(decision).toContain(
      `Pro ${formatInr(PRICES_INR.pro.monthly)} a month or ${formatInr(PRICES_INR.pro.yearly)} a year`,
    );
    expect(decision).toContain('before GST');
  });

  it('are shown in Indian grouping without paise', () => {
    expect(formatInr(3499)).toBe('₹3,499');
    expect(formatInr(109990)).toBe('₹1,09,990');
    expect(formatInr(0)).toBe('₹0');
  });

  it('only the card plans have a price', () => {
    expect(SITE_PLANS.filter((p) => p.price).map((p) => p.key)).toEqual(['starter', 'pro']);
  });
});
