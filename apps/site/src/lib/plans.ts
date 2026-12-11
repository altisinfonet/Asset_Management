import { PRICES_INR } from '@site/config';

/**
 * The plans as the pricing page shows them. The LIMITS mirror the API's plan table, the one place in the code that
 * says what each plan includes: apps/api/src/control-plane/plans.ts (`PLANS`, M6-BILL-02, ED-77). `plans.test.ts`
 * imports that table and fails when a number here differs, so change a plan there first, then here.
 * Prices: `PRICES_INR` in site.config.ts (provisional, plan decision 34).
 */
export type PlanKey = 'free' | 'starter' | 'pro' | 'enterprise';
export type Interval = 'monthly' | 'yearly';

export interface SitePlan {
  key: PlanKey;
  name: string;
  /** Who it suits, one line. */
  summary: string;
  /** Active assets (retired, disposed and archived ones never count); Enterprise: the starting point. */
  assets: number;
  /** Software licence records; null = unlimited. */
  licenses: number | null;
  /** Stored files and photos, GB. */
  storageGb: number;
  /** How long the audit log is kept, months. */
  auditRetentionMonths: number;
  /** API requests a minute; null = by agreement. */
  apiRequestsPerMinute: number | null;
  /** Limit a person to a site. */
  locationScoping: boolean;
  /** SAML single sign-on: no, a paid add-on, or included. */
  saml: 'no' | 'addon' | 'included';
  /** Rupees before GST; null = free (Free) or by agreement (Enterprise). */
  price: Record<Interval, number> | null;
  byAgreement: boolean;
}

export const SITE_PLANS: readonly SitePlan[] = [
  {
    key: 'free',
    name: 'Free',
    summary: 'For a small school or team getting started.',
    assets: 250,
    licenses: 25,
    storageGb: 1,
    auditRetentionMonths: 1,
    apiRequestsPerMinute: 60,
    locationScoping: false,
    saml: 'no',
    price: null,
    byAgreement: false,
  },
  {
    key: 'starter',
    name: 'Starter',
    summary: 'For a school or office with a few hundred devices.',
    assets: 500,
    licenses: null,
    storageGb: 10,
    auditRetentionMonths: 12,
    apiRequestsPerMinute: 120,
    locationScoping: true,
    saml: 'no',
    price: PRICES_INR.starter,
    byAgreement: false,
  },
  {
    key: 'pro',
    name: 'Pro',
    summary: 'For several sites and larger fleets.',
    assets: 2500,
    licenses: null,
    storageGb: 50,
    auditRetentionMonths: 36,
    apiRequestsPerMinute: 600,
    locationScoping: true,
    saml: 'addon',
    price: PRICES_INR.pro,
    byAgreement: false,
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    summary: 'For districts, groups and anyone who needs an agreement.',
    assets: 10000,
    licenses: null,
    storageGb: 250,
    auditRetentionMonths: 36,
    apiRequestsPerMinute: null,
    locationScoping: true,
    saml: 'included',
    price: null,
    byAgreement: true,
  },
];

/** Rupees in Indian digit grouping, no paise on a whole amount: 109990 -> "₹1,09,990" (as the app shows prices). */
export function formatInr(rupees: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(rupees);
}

/** "2,500" with the grouping the plan table uses. */
export function formatCount(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n);
}

/** What the plan includes, one line each (same facts as the app's billing page). */
export function planLines(plan: SitePlan): string[] {
  const lines = [
    plan.byAgreement
      ? `${formatCount(plan.assets)} active assets or more, by agreement`
      : `Up to ${formatCount(plan.assets)} active assets`,
    'Unlimited users',
    'Every module: register, check-out, labels, phone app, stocktake, loans, repairs, reports',
    'CSV and Excel import, Snipe-IT importer',
    'REST API and webhooks',
    plan.licenses === null
      ? 'Unlimited software licences'
      : `Up to ${formatCount(plan.licenses)} software licences`,
  ];
  if (plan.locationScoping) lines.push('Limit a person to a site (location scoping)');
  if (plan.saml === 'addon') lines.push('SAML single sign-on as a paid add-on (coming soon)');
  if (plan.saml === 'included') lines.push('SAML single sign-on included (coming soon)');
  lines.push(
    plan.byAgreement
      ? `Files and photos by agreement (${plan.storageGb} GB to start)`
      : `${plan.storageGb} GB of files and photos`,
  );
  lines.push(
    plan.byAgreement
      ? `Audit log kept for ${plan.auditRetentionMonths} months, or as agreed`
      : `Audit log kept for ${plan.auditRetentionMonths} ${plan.auditRetentionMonths === 1 ? 'month' : 'months'}`,
  );
  lines.push(
    plan.apiRequestsPerMinute === null
      ? 'API rate by agreement'
      : `API: ${plan.apiRequestsPerMinute} requests a minute`,
  );
  if (plan.byAgreement) lines.push('Named contact and onboarding');
  return lines;
}
