/**
 * Every action written to the control-plane operator audit log (`identity.operator_audit.action`), by the console,
 * the sign-in pool, the scheduler and the retention CLI. The contract's `OperatorAuditEvent.action` enum is this
 * list (docs/engineering/tools/gen.mjs; `operator-actions.test.ts` compares them), and the operator console has a
 * label for each one (apps/web, `operator-audit-labels.test.ts`). A new action is added here first.
 */
export const OPERATOR_ACTIONS = [
  // M4-TOPS-01 (ED-58): the console
  'operator.login',
  'operator.logout',
  'operator.organisation.create',
  'operator.organisation.resend_invitation',
  'operator.organisation.suspend',
  'operator.organisation.reactivate',
  // M5 (ED-75): an organisation's API rate limit set by the CLI
  'operator.organisation.api_limit_set',
  // M4-DB-02 (ED-62): the retention CLI and the scheduler
  'operator.organisation.purged',
  'operator.person.erased',
  'operator.retention.partitions_dropped',
  'operator.retention.audit_purged',
  // 0.8.5 (ED-93): the retention periods of sessions, security log, operator audit, notifications, support, sign-ups
  'operator.retention.records_purged',
  // M6 (ED-77, ED-78): the Plan action and the scheduler's contract job
  'operator.organisation.plan_set',
  // a second Free organisation approved: no longer written since 0.6.7 (ED-78 amendment of 2026-12-11); older
  // entries keep it
  'operator.signup.free_approved',
  'operator.organisation.contract_reminder',
  'operator.organisation.plan_lapsed',
  // M6-BILL-01/03 (ED-79): written by the sign-in pool when Razorpay changed a plan
  'operator.organisation.plan_checkout',
  'operator.organisation.plan_payment',
  // M6-BILL-03 (ED-81): paid but unfinished sign-ups (the scheduler's sweep, an operator's refund by hand)
  'operator.billing.unfinished_signup_swept',
  'operator.billing.unfinished_signup_resolved',
  // M6-TOPS-04 (ED-82): the support console (`operator.support.request` is written by the api's sign-in pool for
  // every request of a support session)
  'operator.support.session_started',
  'operator.support.session_ended',
  'operator.support.request',
  // M6-BILL-01 (ED-85): the payment providers and the routing rules (the console)
  'operator.billing.provider_added',
  'operator.billing.provider_updated',
  'operator.billing.provider_keys_changed',
  'operator.billing.provider_tested',
  'operator.billing.provider_enabled',
  'operator.billing.provider_disabled',
  'operator.billing.provider_removed',
  'operator.billing.routing_updated',
  // 0.7.2 (ED-85 phase 2): an operator's refund of a paid payment, with its reason and credit note
  'operator.billing.payment_refunded',
  // ED-87 (0.8.0): a language switched on or off, or marked beta
  'operator.language.updated',
  // plan decision 37 (ED-88): the price list per currency (code asked again) and the currency of a paying country
  'operator.billing.prices_updated',
  'operator.billing.currency_rules_updated',
  // M6-TOPS-03 (ED-96): an operator opened an organisation's Usage page (counts only, no personal data)
  'operator.organisation.usage_viewed',
  // M6-TOPS-02 (ED-94): Cancel organisation, Undo cancel, the legal hold (the console) and the last notice before the
  // purge (the scheduler; the purge itself is `operator.organisation.purged`)
  'operator.organisation.cancel',
  'operator.organisation.cancel_undone',
  'operator.organisation.legal_hold',
  'operator.organisation.purge_notice',
  // 0.8.8 (ED-101): Settings (the names of the changed fields, never a secret)
  'operator.settings.email_saved',
  'operator.settings.email_tested',
  'operator.settings.email_switched_on',
  'operator.settings.email_switched_off',
  'operator.settings.branding_updated',
  'operator.settings.general_updated',
  // 0.8.9 (ED-102): the file storage (never a key; the counts of the check, never a file)
  'operator.settings.storage_saved',
  'operator.settings.storage_tested',
  'operator.settings.storage_switched_on',
  'operator.settings.storage_switched_off',
  // ED-110: "Reset demo data" of the sales demo organisation: asked for (the console, refusals too), and its result
  // (the scheduler)
  'operator.organisation.demo_reset_requested',
  'operator.organisation.demo_reset',
] as const;

export type OperatorAuditAction = (typeof OPERATOR_ACTIONS)[number];
