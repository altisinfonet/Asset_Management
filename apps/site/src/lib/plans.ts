import { PRICES_INR } from '@site/config';
import { getTranslator, type SiteTranslator } from '@/i18n';
import { fallbackPrices } from '@/lib/live-prices';

/**
 * The plans as the pricing page shows them. The LIMITS mirror the API's plan table, the one place in the code that
 * says what each plan includes: apps/api/src/control-plane/plans.ts (`PLANS`, M6-BILL-02, ED-77). `plans.test.ts`
 * imports that table and fails when a number here differs, so change a plan there first, then here.
 * Prices: the app's live price list in the visitor's currency (src/lib/live-prices.ts, 0.8.1); `PRICES_INR` of
 * site.config.ts is the build-time fallback the static pages show first.
 */
export type PlanKey = 'free' | 'starter' | 'pro' | 'enterprise';
export type Interval = 'monthly' | 'yearly';

export interface SitePlan {
  key: PlanKey;
  /** The plan's name as the API's plan table spells it (the pages show `plans.<key>.name` of the catalogue). */
  name: string;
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
  /** Alerts to Slack and Microsoft Teams channels. */
  chatAlerts: boolean;
  /** SAML single sign-on: no, a paid add-on, or included. */
  saml: 'no' | 'addon' | 'included';
  /** The fallback price in rupees before GST (PRICES_INR); null = free (Free) or by agreement (Enterprise). */
  price: Record<Interval, number> | null;
  byAgreement: boolean;
}

export const SITE_PLANS: readonly SitePlan[] = [
  {
    key: 'free',
    name: 'Free',
    assets: 250,
    licenses: 25,
    storageGb: 1,
    auditRetentionMonths: 1,
    apiRequestsPerMinute: 60,
    locationScoping: false,
    chatAlerts: false,
    saml: 'no',
    price: null,
    byAgreement: false,
  },
  {
    key: 'starter',
    name: 'Starter',
    assets: 500,
    licenses: null,
    storageGb: 10,
    auditRetentionMonths: 12,
    apiRequestsPerMinute: 120,
    locationScoping: true,
    chatAlerts: true,
    saml: 'no',
    price: PRICES_INR.starter,
    byAgreement: false,
  },
  {
    key: 'pro',
    name: 'Pro',
    assets: 2500,
    licenses: null,
    storageGb: 50,
    auditRetentionMonths: 36,
    apiRequestsPerMinute: 600,
    locationScoping: true,
    chatAlerts: true,
    saml: 'addon',
    price: PRICES_INR.pro,
    byAgreement: false,
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    assets: 10000,
    licenses: null,
    storageGb: 250,
    auditRetentionMonths: 36,
    apiRequestsPerMinute: null,
    locationScoping: true,
    chatAlerts: true,
    saml: 'included',
    price: null,
    byAgreement: true,
  },
];

/** Rupees in Indian digit grouping, no paise on a whole amount: 109990 -> "₹1,09,990" (as the app shows prices). */
export function formatInr(rupees: number): string {
  return getTranslator('en').inr(rupees);
}

/** "2,500" with the grouping the plan table uses. */
export function formatCount(n: number): string {
  return getTranslator('en').number(n);
}

/**
 * What the plan includes, one line each (same facts as the app's billing page), in the translator's language
 * (English by default: the words of the API's plan table, plans.test.ts).
 */
export function planLines(plan: SitePlan, tr: SiteTranslator = getTranslator('en')): string[] {
  const { t, number } = tr;
  const lines = [
    plan.byAgreement
      ? t('plans.lines.assetsByAgreement', { assets: number(plan.assets) })
      : t('plans.lines.assetsUpTo', { assets: number(plan.assets) }),
    t('plans.lines.users'),
    t('plans.lines.modules'),
    t('plans.lines.import'),
    t('plans.lines.api'),
    plan.licenses === null
      ? t('plans.lines.licencesUnlimited')
      : t('plans.lines.licencesUpTo', { licences: number(plan.licenses) }),
  ];
  if (plan.locationScoping) lines.push(t('plans.lines.scoping'));
  if (plan.chatAlerts) lines.push(t('plans.lines.chatAlerts'));
  if (plan.saml === 'addon') lines.push(t('plans.lines.samlAddon'));
  if (plan.saml === 'included') lines.push(t('plans.lines.samlIncluded'));
  lines.push(
    plan.byAgreement
      ? t('plans.lines.storageByAgreement', { gb: number(plan.storageGb) })
      : t('plans.lines.storage', { gb: number(plan.storageGb) }),
  );
  lines.push(
    plan.byAgreement
      ? t('plans.lines.auditByAgreement', { months: number(plan.auditRetentionMonths) })
      : t('plans.lines.audit', { count: plan.auditRetentionMonths }),
  );
  lines.push(
    plan.apiRequestsPerMinute === null
      ? t('plans.lines.apiRateByAgreement')
      : t('plans.lines.apiRate', { rate: number(plan.apiRequestsPerMinute) }),
  );
  if (plan.byAgreement) lines.push(t('plans.lines.namedContact'));
  return lines;
}

/** The pricing table's plans and labels in the translator's language (src/components/pricing-table.tsx). */
export function pricingTableProps(tr: SiteTranslator) {
  const { t } = tr;
  return {
    contactHref: tr.path('/contact/'),
    labels: {
      period: t('pricing.table.period'),
      monthly: t('pricing.table.monthly'),
      yearly: t('pricing.table.yearly'),
      yearlyNote: t('pricing.table.yearlyNote'),
      switchNote: t('pricing.table.switchNote'),
      perMonth: t('pricing.table.perMonth'),
      perYear: t('pricing.table.perYear'),
      plusGst: t('prices.plusGst'),
      notAvailable: t('prices.notAvailable'),
      forever: t('pricing.table.forever'),
      contactUs: t('common.contactUs'),
      startFree: t('common.startFree'),
    },
    plans: SITE_PLANS.map((plan) => {
      const name = t(`plans.${plan.key}.name`);
      return {
        key: plan.key,
        name,
        summary: t(`plans.${plan.key}.summary`),
        paid: plan.price !== null,
        byAgreement: plan.byAgreement,
        choose: t('pricing.table.choose', { plan: name }),
        lines: planLines(plan, tr),
      };
    }),
  };
}

/** The build-time fallback of the live prices: `PRICES_INR` (site.config.ts) as a price list. */
export function fallbackPriceList() {
  return fallbackPrices(PRICES_INR);
}
