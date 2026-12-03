import { describe, expect, it } from 'vitest';
import { ORG_ONLY_PERMISSIONS, PERMISSIONS } from '../auth/index.js';
import { onboardingDto } from './onboarding.service.js';
import {
  ONBOARDING_STEPS,
  isKnownCurrency,
  onboardingStepSchema,
  organisationSettingsSchema,
  parseSteps,
} from './schemas.js';

describe('onboarding (M4-TOPS-03, ED-60)', () => {
  it('an organisation without a row has the guide not offered, five steps to do and no activation', () => {
    expect(onboardingDto(null)).toEqual({
      status: 'not_offered',
      started_at: null,
      completed_at: null,
      dismissed_at: null,
      steps: ONBOARDING_STEPS.map((key) => ({ key, state: 'pending', at: null })),
      activation: { first_asset_at: null, hundred_assets_at: null, first_label_printed_at: null },
    });
  });

  it('reads the stored steps defensively: anything unexpected is a step still to do', () => {
    expect(
      parseSteps({
        details: { state: 'done', at: '2026-12-03T10:00:00.000Z' },
        currency: { state: 'finished', at: 'x' },
        team: 'skipped',
        payroll: { state: 'done', at: 'y' },
      }),
    ).toEqual({ details: { state: 'done', at: '2026-12-03T10:00:00.000Z' } });
    expect(parseSteps(null)).toEqual({});
    expect(parseSteps([1, 2])).toEqual({});
  });

  it('a step is done, skipped or pending, nothing else', () => {
    expect(onboardingStepSchema.safeParse({ state: 'skipped' }).success).toBe(true);
    expect(onboardingStepSchema.safeParse({ state: 'finished' }).success).toBe(false);
    expect(onboardingStepSchema.safeParse({ state: 'done', extra: 1 }).success).toBe(false);
  });

  it('the organisation settings trim the name and accept only ISO 4217 codes the runtime knows', () => {
    expect(
      organisationSettingsSchema.parse({ name: '  Acme Schools ', base_currency: 'INR' }),
    ).toEqual({ name: 'Acme Schools', base_currency: 'INR' });
    for (const bad of ['ABC', 'usd', 'US', 'EURO']) {
      expect(
        organisationSettingsSchema.safeParse({ name: 'X', base_currency: bad }).success,
        bad,
      ).toBe(false);
    }
    expect(
      organisationSettingsSchema.safeParse({ name: '   ', base_currency: 'USD' }).success,
    ).toBe(false);
    expect(isKnownCurrency('EUR')).toBe(true);
  });

  it('organisation:manage is in the catalogue and never granted by a location-scoped role', () => {
    expect(PERMISSIONS).toContain('organisation:manage');
    expect(ORG_ONLY_PERMISSIONS).toContain('organisation:manage');
  });
});
