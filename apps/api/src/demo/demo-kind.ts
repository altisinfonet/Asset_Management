import { isAppReviewSettings } from '../app-review/policy.js';

/**
 * `app.tenant.settings.sales_demo = true` marks the sales demo organisation (ED-110): the one the founder shows to
 * prospective customers. Set only by `cli demo:sales-tenant` (and kept by its reset); no endpoint writes it.
 */
export const SALES_DEMO_SETTING = 'sales_demo';
/** The Owner's `user_account.id`, set with the mark: the one login a reset keeps. */
export const SALES_DEMO_OWNER_SETTING = 'sales_demo_owner';

export type DemoKind = 'app_review' | 'sales_demo';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function setting(settings: unknown, key: string): unknown {
  return settings && typeof settings === 'object'
    ? (settings as Record<string, unknown>)[key]
    : undefined;
}

export function isSalesDemoSettings(settings: unknown): boolean {
  return setting(settings, SALES_DEMO_SETTING) === true;
}

/** Which demo organisation the settings mark, if any. App Review wins if both marks are somehow set. */
export function demoKindOf(settings: unknown): DemoKind | null {
  if (isAppReviewSettings(settings)) return 'app_review';
  return isSalesDemoSettings(settings) ? 'sales_demo' : null;
}

export function salesDemoOwnerOf(settings: unknown): string | null {
  const id = setting(settings, SALES_DEMO_OWNER_SETTING);
  return typeof id === 'string' && UUID.test(id) ? id : null;
}
