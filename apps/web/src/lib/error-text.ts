import { intlLocale } from '@assettracker/schemas';
import type { Translator } from '@/i18n';
import type { UiError } from '@/lib/api';
import { formatByteUnit } from '@/lib/bytes';

/** Keys of a `409` problem's `usage` member the API sends today, with a catalogue key each. */
const USAGE_LABELS = {
  assets: 'usage.assets',
  people: 'usage.people',
  models: 'usage.models',
  custom_fields: 'usage.customFields',
  assets_with_values: 'usage.assetsWithValues',
  children: 'usage.children',
  locations: 'usage.locations',
  open_assignments: 'usage.openAssignments',
  assignments: 'usage.openAssignments',
  login_accounts: 'usage.loginAccounts',
  accessories: 'usage.accessories',
  consumables: 'usage.consumables',
  seats_in_use: 'usage.seatsInUse',
} as const;

/** "12 assets, 3 models" for the `usage` of a 409; empty when the problem carried none. */
export function usageSummary(t: Translator['t'], usage: UiError['usage']): string {
  if (!usage) return '';
  return Object.entries(usage)
    .filter(([, count]) => count > 0)
    .map(([what, count]) =>
      what in USAGE_LABELS
        ? t(USAGE_LABELS[what as keyof typeof USAGE_LABELS], { count })
        : `${what}: ${count}`,
    )
    .join(', ');
}

/**
 * The sentence to show for a failed call: the counts of what still uses the record when the API
 * sent them (409 `usage`; accessories still checked out to an asset get their own sentence), else the problem's own `detail`, else the catalogue message of the status.
 */
export function uiErrorText(t: Translator['t'], error: UiError): string {
  // ED-82: a support session's limits have one sentence each, whatever the API's detail says
  if (error.code === 'support-read-only' || error.code === 'support-not-allowed') {
    return t(error.messageKey);
  }
  // 0.8.3: a payment refused for the customer's location: why, and what to do (the API's detail is English)
  if (error.code === 'payment-location-mismatch')
    return locationRefusalText(t, error.locationRefusal);
  // ED-77: one sentence for every screen that adds assets, accounts or licences at the plan's limit
  const plan = planLimitText(t, error);
  if (plan) return plan;
  // Archiving or disposing of an asset that accessories are still checked out to (M2-LIFE-05):
  // `usage` is `{ accessory_assignments, units }`, which reads badly as a generic count list.
  const held = error.usage?.accessory_assignments;
  if (held) {
    return t('error.accessoriesHeld', { count: error.usage?.units ?? held, assignments: held });
  }
  const used = usageSummary(t, error.usage);
  if (used) return t('error.inUse', { usage: used });
  return error.detail ?? t(error.messageKey);
}

/**
 * 0.8.3 (ED-88 amendment): the sentence of a payment refused because the evidence places the customer in India and the
 * payment is not in INR (refunded in full): the card was issued in India, or the billing details or the connection
 * say India.
 */
export function locationRefusalText(t: Translator['t'], reason: string | null | undefined): string {
  return reason === 'card_issued_in_india'
    ? t('plan.location.refusedCard')
    : t('plan.location.refusedLocated');
}

/**
 * The sentence of a plan refusal (ED-77), or null for any other error: "Your plan allows 250 active
 * assets. Retire assets or upgrade." (or the users / licences variant), and "This is not included in
 * your plan." for a module or feature the plan leaves out.
 */
export function planLimitText(t: Translator['t'], error: UiError): string | null {
  const plan = error.planLimit;
  if (!plan) return null;
  if (plan.code === 'plan-feature') return t('plan.refused.feature');
  if (plan.limit === undefined) return error.detail ?? t('plan.refused.generic');
  // ED-81: "Your plan includes 1 GB of files. Delete files or upgrade." (the size in the reader's regional format)
  if (plan.limitType === 'storage')
    return t('plan.refused.storage', { size: storageSize(plan.limit, t.locale) });
  const type = plan.limitType ?? 'assets';
  return t(`plan.refused.${type}`, { limit: countText(plan.limit, t.locale) });
}

/** A count in the reader's regional format ("2,500", "2.500"); English when the format is unknown. */
function countText(value: number, locale = 'en'): string {
  try {
    return new Intl.NumberFormat(intlLocale(locale)).format(value);
  } catch {
    return new Intl.NumberFormat('en').format(value);
  }
}

/**
 * A storage size as the plan pages say it (ED-81): binary units like the API ("1 GB" = 1024^3 bytes),
 * whole numbers without decimals, one decimal otherwise ("1.5 GB", "512 MB"), in the reader's regional format
 * (`locale`: "1,5 GB" in German, "1,5 Go" in French).
 */
export function storageSize(bytes: number, locale = 'en'): string {
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (bytes >= GB) return formatByteUnit(bytes / GB, 'gigabyte', locale);
  if (bytes >= MB) return formatByteUnit(bytes / MB, 'megabyte', locale);
  if (bytes >= KB) return formatByteUnit(bytes / KB, 'kilobyte', locale, 0);
  return formatByteUnit(bytes, 'byte', locale, 0);
}
