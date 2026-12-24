import type { components } from '@axemtra/api-client';
import type { Translator } from '@/i18n';
import type { TranslationKey } from '@/i18n/messages/en';

export type OperatorAuditAction = components['schemas']['OperatorAuditEvent']['action'];

/**
 * Every operator action of the contract (`OperatorAuditEvent.action`), grouped for the action filter. The type
 * check below fails the build when the contract gains an action that is in no group, and
 * `operator-audit-labels.test.ts` fails when one has no words.
 */
export const OPERATOR_ACTION_GROUPS = {
  access: ['operator.login', 'operator.logout'],
  organisations: [
    'operator.organisation.create',
    'operator.organisation.resend_invitation',
    'operator.organisation.suspend',
    'operator.organisation.reactivate',
    // M6-TOPS-02 (ED-94): cancelling an organisation and the legal hold
    'operator.organisation.cancel',
    'operator.organisation.cancel_undone',
    'operator.organisation.legal_hold',
    'operator.organisation.api_limit_set',
    'operator.signup.free_approved',
    // M6-TOPS-03 (ED-96): an operator opened an organisation's usage
    'operator.organisation.usage_viewed',
    // ED-110: "Reset demo data" of the sales demo organisation
    'operator.organisation.demo_reset_requested',
    'operator.organisation.demo_reset',
  ],
  plans: [
    'operator.organisation.plan_set',
    'operator.organisation.plan_checkout',
    'operator.organisation.plan_payment',
    'operator.organisation.contract_reminder',
    'operator.organisation.plan_lapsed',
    'operator.billing.unfinished_signup_swept',
    'operator.billing.unfinished_signup_resolved',
  ],
  // ED-85: the payment providers and the routing rules
  payments: [
    'operator.billing.provider_added',
    'operator.billing.provider_updated',
    'operator.billing.provider_keys_changed',
    'operator.billing.provider_tested',
    'operator.billing.provider_enabled',
    'operator.billing.provider_disabled',
    'operator.billing.provider_removed',
    'operator.billing.routing_updated',
    // 0.7.2: an operator's refund of a paid payment
    'operator.billing.payment_refunded',
    // 0.8.0 (ED-88): the price list and the currency of a paying country
    'operator.billing.prices_updated',
    'operator.billing.currency_rules_updated',
  ],
  // ED-87: a language switched on or off
  languages: ['operator.language.updated'],
  // ED-101: the settings of the whole service
  settings: [
    'operator.settings.email_saved',
    'operator.settings.email_tested',
    'operator.settings.email_switched_on',
    'operator.settings.email_switched_off',
    'operator.settings.branding_updated',
    'operator.settings.general_updated',
    // ED-102
    'operator.settings.storage_saved',
    'operator.settings.storage_tested',
    'operator.settings.storage_switched_on',
    'operator.settings.storage_switched_off',
  ],
  support: [
    'operator.support.session_started',
    'operator.support.request',
    'operator.support.session_ended',
  ],
  data: [
    'operator.organisation.purge_notice',
    'operator.organisation.purged',
    'operator.person.erased',
    'operator.retention.partitions_dropped',
    'operator.retention.audit_purged',
    'operator.retention.records_purged',
  ],
} as const satisfies Record<string, readonly OperatorAuditAction[]>;

export type OperatorActionGroup = keyof typeof OPERATOR_ACTION_GROUPS;

type Grouped = (typeof OPERATOR_ACTION_GROUPS)[OperatorActionGroup][number];
// a contract action in no group is a type error here
const everyActionIsGrouped: [Exclude<OperatorAuditAction, Grouped>] extends [never] ? true : false =
  true;
void everyActionIsGrouped;

export const OPERATOR_ACTIONS: readonly OperatorAuditAction[] =
  Object.values(OPERATOR_ACTION_GROUPS).flat();

/** The message key of an action (`operator.organisation.suspend` -> `...actions.organisation_suspend`). */
export function actionKey(action: string): TranslationKey {
  return `operator.audit.actions.${action.replace(/^operator\./, '').replace(/\./g, '_')}` as TranslationKey;
}

const isKnown = (action: string): action is OperatorAuditAction =>
  (OPERATOR_ACTIONS as readonly string[]).includes(action);

type Detail = Record<string, unknown>;

/** The part of the app a support request went to (`/v1/stock-items/...` -> "stock items"). */
function area(t: Translator['t'], path: unknown): string {
  const segment = typeof path === 'string' ? /^\/v1\/([^/?#]+)/.exec(path)?.[1] : undefined;
  if (!segment) return t('operator.audit.request.areaUnknown');
  if (segment === 'auth') return t('operator.audit.request.areaAuth');
  // the screens say "licence" (British spelling) where the API's paths say `license`
  return segment.replace(/[-_]+/g, ' ').replace(/\blicense/g, 'licence');
}

/**
 * One request of a support session in words, from its detail: "Support viewed assets", "Support changed people",
 * "Support was refused (read-only)".
 */
export function supportRequestLabel(t: Translator['t'], detail: Detail): string {
  const refused = detail.refused;
  if (refused === 'support-read-only') return t('operator.audit.request.refusedReadOnly');
  if (refused === 'support-not-allowed') return t('operator.audit.request.refusedNotAllowed');
  if (typeof refused === 'string' && refused) return t('operator.audit.request.refused');
  const where = area(t, detail.path);
  const method = typeof detail.method === 'string' ? detail.method.toUpperCase() : '';
  if (method === 'GET' || method === 'HEAD')
    return t('operator.audit.request.viewed', { area: where });
  if (method === 'POST' || method === 'PUT' || method === 'PATCH')
    return t('operator.audit.request.changed', { area: where });
  if (method === 'DELETE') return t('operator.audit.request.deleted', { area: where });
  return t('operator.audit.request.other', { area: where });
}

/**
 * An entry's action in plain words. A failed sign-in and a refused support session have their own words; a
 * support request is described from its method and path; an action this console does not know (a newer API)
 * shows its code.
 */
export function actionLabel(
  t: Translator['t'],
  action: string,
  event?: { outcome?: string; detail?: Detail },
): string {
  if (!isKnown(action)) return action;
  if (action === 'operator.support.request' && event?.detail)
    return supportRequestLabel(t, event.detail);
  if (event?.outcome === 'failed') {
    if (action === 'operator.login') return t('operator.audit.actions.login_failed');
    if (action === 'operator.support.session_started')
      return t('operator.audit.actions.support_session_started_failed');
    if (action === 'operator.billing.payment_refunded')
      return t('operator.audit.actions.billing_payment_refunded_failed');
    if (action === 'operator.billing.prices_updated')
      return t('operator.audit.actions.billing_prices_updated_failed');
  }
  return t(actionKey(action));
}
