import type { components } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import type { Versioned } from '@/lib/registry/types';

/**
 * The first-run set-up guide (M4-TOPS-03, ED-60) and the organisation's name and currency over the
 * generated client: `GET /v1/onboarding`, `POST /v1/onboarding/start|dismiss`,
 * `PUT /v1/onboarding/steps/{step}` and `GET/PUT /v1/settings/organisation`. All of them need
 * `organisation:manage` (an organisation-wide Administrator).
 */
type S = components['schemas'];
export type Onboarding = S['Onboarding'];
export type OnboardingStep = S['OnboardingStep'];
export type OnboardingStepKey = OnboardingStep['key'];
export type OnboardingStepState = OnboardingStep['state'];
export type GuideStatus = Onboarding['status'];
export type OrganisationSettings = S['OrganisationSettings'];

/** Who sees the guide and may change the organisation's name and currency. */
export const ORGANISATION_MANAGE = 'organisation:manage';

/** The order the guide shows its steps in (the API answers all five, in this order). */
export const STEP_KEYS: readonly OnboardingStepKey[] = [
  'details',
  'currency',
  'team',
  'import',
  'labels',
];

const http = () => getApi().http;
const ORG_PATH = '/v1/settings/organisation';

export const onboardingApi = {
  async get(): Promise<Onboarding> {
    const { data } = await http().GET('/v1/onboarding');
    return data as Onboarding;
  },
  /** Opens the guide (from any status); the first opening is recorded. */
  async start(): Promise<Onboarding> {
    const { data } = await http().POST('/v1/onboarding/start');
    return data as Onboarding;
  },
  /** Hides an open guide; Settings > Set-up guide opens it again. */
  async dismiss(): Promise<Onboarding> {
    const { data } = await http().POST('/v1/onboarding/dismiss');
    return data as Onboarding;
  },
  async setStep(step: OnboardingStepKey, state: OnboardingStepState): Promise<Onboarding> {
    const { data } = await http().PUT('/v1/onboarding/steps/{step}', {
      params: { path: { step } },
      body: { state },
    });
    return data as Onboarding;
  },
};

export const organisationSettingsApi = {
  async get(): Promise<Versioned<OrganisationSettings>> {
    const { data } = await http().GET(ORG_PATH);
    return { value: data as OrganisationSettings, etag: getApi().etags.etagFor(ORG_PATH) };
  },
  async put(
    body: S['OrganisationSettingsUpdate'],
    etag?: string,
  ): Promise<Versioned<OrganisationSettings>> {
    const ifMatch = etag ?? (await organisationSettingsApi.get()).etag ?? '';
    const { data } = await http().PUT(ORG_PATH, {
      params: { header: { 'If-Match': ifMatch } },
      body,
    });
    return { value: data as OrganisationSettings, etag: getApi().etags.etagFor(ORG_PATH) };
  },
};

/** Steps that are done or skipped. */
export function finishedCount(onboarding: Onboarding): number {
  return onboarding.steps.filter((s) => s.state !== 'pending').length;
}

/** Every ISO 4217 code the browser knows, sorted (a short fallback list without Intl support). */
export function currencyCodes(): string[] {
  try {
    const codes = Intl.supportedValuesOf('currency');
    if (codes.length > 0) return [...codes].sort();
  } catch {
    // older engines: the common ones
  }
  return ['AUD', 'CAD', 'CHF', 'EUR', 'GBP', 'INR', 'JPY', 'NZD', 'SGD', 'USD', 'ZAR'];
}
