import {
  isCountryCode,
  normaliseLanguage,
  normaliseLocale,
  normaliseTimeZone,
} from '@assettracker/schemas';
import { z } from 'zod';

/** The steps of the first-run set-up guide, in the order the web shows them (M4-TOPS-03, ED-60). */
export const ONBOARDING_STEPS = ['details', 'currency', 'team', 'import', 'labels'] as const;
export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number];

export const GUIDE_STATUSES = ['open', 'completed', 'dismissed', 'not_offered'] as const;
export type GuideStatus = (typeof GUIDE_STATUSES)[number];

export const stepKeySchema = z.enum(ONBOARDING_STEPS);

/** `PUT /v1/onboarding/steps/{step}`: `pending` puts a step back on the list. */
export const onboardingStepSchema = z.strictObject({
  state: z.enum(['done', 'skipped', 'pending']),
});
export type OnboardingStepInput = z.output<typeof onboardingStepSchema>;

/** What is stored per step in `app.tenant_onboarding.steps` (a missing key is a step still to do). */
const storedStepSchema = z.object({
  state: z.enum(['done', 'skipped']),
  at: z.string(),
});
export type StoredStep = z.output<typeof storedStepSchema>;

/** Reads the free-form jsonb defensively: anything unexpected counts as "still to do". */
export function parseSteps(raw: unknown): Partial<Record<OnboardingStepKey, StoredStep>> {
  const out: Partial<Record<OnboardingStepKey, StoredStep>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of ONBOARDING_STEPS) {
    const parsed = storedStepSchema.safeParse((raw as Record<string, unknown>)[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out;
}

/** Every ISO 4217 code the runtime knows (Node's ICU), e.g. USD, EUR, INR. */
const CURRENCIES: ReadonlySet<string> = new Set(
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [],
);

export function isKnownCurrency(code: string): boolean {
  return CURRENCIES.size === 0 ? /^[A-Z]{3}$/.test(code) : CURRENCIES.has(code);
}

/**
 * ED-84: an IANA time zone of the shared list (`@assettracker/schemas` `TIME_ZONES`), stored under its current name
 * (`Asia/Calcutta` becomes `Asia/Kolkata`, letter case is forgiven); anything else is a `422`.
 */
export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (v) => normaliseTimeZone(v) !== null,
    'This is not a time zone we know: use an IANA name such as Asia/Kolkata or Europe/London.',
  )
  .transform((v) => normaliseTimeZone(v)!);

// [LOCALE] ED-87: the organisation's default language (a code of the list; the service checks it is switched on) and
// regional format (a BCP 47 tag of the list, stored under its canonical case); anything else is a `422`.
export const organisationLanguageSchema = z
  .string()
  .trim()
  .max(10)
  .refine(
    (v) => normaliseLanguage(v) !== null,
    'This is not a language of the app: use en, hi, es, fr, de or ar.',
  )
  .transform((v) => normaliseLanguage(v)!);
export const organisationLocaleSchema = z
  .string()
  .trim()
  .max(35)
  .refine(
    (v) => normaliseLocale(v) !== null,
    'This is not a regional format we know: use one of the list, such as en-IN, en-GB or de-DE.',
  )
  .transform((v) => normaliseLocale(v)!);
// [ORG-INTL] BEGIN 0.8.0 (ED-86): the organisation's country, first day of the week and financial year start
const organisationIntlShape = {
  country: z
    .string()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter ISO 3166-1 country code in capitals, for example IN.')
    .refine(isCountryCode, 'This is not a country code we know (ISO 3166-1 alpha-2).')
    .optional(),
  first_day_of_week: z.number().int().min(1).max(7).optional(),
  financial_year_start_month: z.number().int().min(1).max(12).optional(),
};
// [ORG-INTL] END

/**
 * `PUT /v1/settings/organisation`: the organisation's name and currency (both required) and, since 0.6.9, its time
 * zone (optional: left out = unchanged, so a client written before 0.6.9 keeps working); since 0.8.0 its country, first
 * day of the week and financial year start (each optional the same way).
 */
export const organisationSettingsSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  base_currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Use a three-letter ISO 4217 code in capitals, for example USD.')
    .refine(isKnownCurrency, 'This is not a currency code we know (ISO 4217).'),
  time_zone: timeZoneSchema.optional(),
  // ED-87 (0.8.0): optional, left out = unchanged
  language: organisationLanguageSchema.optional(),
  locale: organisationLocaleSchema.optional(),
  ...organisationIntlShape,
});
export type OrganisationSettingsInput = z.output<typeof organisationSettingsSchema>;
