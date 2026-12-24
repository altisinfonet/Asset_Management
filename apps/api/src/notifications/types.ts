/**
 * The notification type registry (M2-NOT-01): every kind of notification the product can send, with
 * what it means, who gets it by default and how it is delivered until the user decides otherwise.
 * Modules register their types HERE (one entry each); the texts live in `templates.ts`; the outbox
 * events that produce them are mapped in `subscriptions.ts`. `GET /v1/notification-preferences` and
 * `GET /v1/notification-rules` are generated from this table, and a type that is not in it cannot be
 * stored in `notification_rule` / `notification_preference` or notified.
 */
export type EmailMode = 'immediate' | 'digest' | 'off';
export const EMAIL_MODES: readonly EmailMode[] = ['immediate', 'digest', 'off'];

export interface NotificationTypeDef {
  /** Short name shown in the preferences screen. */
  label: string;
  /** One sentence: when this notification is sent. */
  description: string;
  /** Who gets it by default, in words (admin rules screen). */
  recipients: string;
  /**
   * The recipients are "users that hold a permission", so an administrator may address the type to
   * other roles (`notification_rule.recipient_roles`). Types addressed to one specific user (the
   * uploader, the borrower) are not configurable.
   */
  roleConfigurable: boolean;
  /**
   * What a user gets until they choose. `push` (M6-MOBL-03, ED-95): on the phones where the person turned phone
   * notifications on. On by default for what is about the person's own items or needs action soon (the types that
   * mail at once and "assigned to you"); off for the daily-digest kinds (stock, licence and warranty ends) and for
   * what follows a request made on the web (exports, labels, imports).
   */
  defaults: { inApp: boolean; email: EmailMode; push: boolean };
}

export const NOTIFICATION_TYPES = {
  // ---- events that exist on main today
  'attachment.infected': {
    label: 'File blocked by the virus scan',
    description: 'A file you uploaded was found to contain malware and was removed.',
    recipients: 'The user who uploaded the file.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  'asset.checked_out': {
    label: 'Asset assigned to you',
    description: 'An asset was checked out to you.',
    recipients: 'The person the asset was checked out to, when they have a login.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'off', push: true },
  },
  'export.completed': {
    label: 'Export ready',
    description: 'A CSV export you requested is ready to download.',
    recipients: 'The user who requested the export.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'off', push: false },
  },
  // M4-SHA-02 (ED-63): the full data export of the organisation
  'data_export.ready': {
    label: 'Data export ready',
    description: "The full export of your organisation's data you asked for is ready to download.",
    recipients: 'The administrator who asked for the export.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: false },
  },
  'data_export.failed': {
    label: 'Data export failed',
    description: "The full export of your organisation's data you asked for could not be made.",
    recipients: 'The administrator who asked for the export.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: false },
  },
  // ---- events other M2 stories emit (their subscriptions are listed in subscriptions.ts)
  'consumable.low_stock': {
    label: 'Low stock',
    description: 'A consumable fell to or below its reorder level.',
    recipients: 'Users who manage consumables.',
    roleConfigurable: true,
    defaults: { inApp: true, email: 'digest', push: false },
  },
  'accessory.low_stock': {
    label: 'Low accessory stock',
    description: 'The accessories on the shelf fell to or below the minimum.',
    recipients: 'Users who manage accessories.',
    roleConfigurable: true,
    defaults: { inApp: true, email: 'digest', push: false },
  },
  // M2-REG-04 (ED-42): the in-stock units of a model fell to or below its minimum
  'asset_model.low_stock': {
    label: 'Low model stock',
    description: 'The units of a model in stock fell to or below its minimum.',
    recipients: 'Users who add assets for the whole organisation.',
    roleConfigurable: true,
    defaults: { inApp: true, email: 'digest', push: false },
  },
  // M5-LIC-03 (ED-66): a licence or an asset's warranty ends within a lead time of the expiry alert settings
  'license.expiring': {
    label: 'Licence expiring',
    description: 'A software licence ends soon (60, 30 and 7 days before by default).',
    recipients: 'Users who manage licences.',
    roleConfigurable: true,
    defaults: { inApp: true, email: 'digest', push: false },
  },
  'asset.warranty_expiring': {
    label: 'Warranty ending',
    description: "An asset's warranty ends soon (30 days before by default).",
    recipients: 'Users who edit assets (location-scoped users for the assets of their sites).',
    roleConfigurable: true,
    defaults: { inApp: true, email: 'digest', push: false },
  },
  'label.batch.failed': {
    label: 'Labels could not be rendered',
    description: 'A batch of labels you asked for could not be produced.',
    recipients: 'The user who requested the batch.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'off', push: false },
  },
  'label.batch.ready': {
    label: 'Labels ready',
    description: 'A batch of labels you asked for is ready to print.',
    recipients: 'The user who requested the batch.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'off', push: false },
  },
  'loan.overdue': {
    label: 'Loan overdue',
    description: 'A loaned asset was not returned by its due date.',
    recipients:
      'The borrower (with a login: in-app and e-mail; without one: e-mail only, when the pool allows it) and the pool owner or users who manage loaner pools.',
    roleConfigurable: true,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  'loan.due_soon': {
    label: 'Loan due soon',
    description: 'A loaned asset is due back shortly.',
    recipients:
      'The borrower (with a login: in-app and e-mail; without one: e-mail only, when the pool allows it).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M5-HOOK-02 (ED-74): a webhook endpoint paused itself after repeated failure
  'webhook_endpoint.paused': {
    label: 'Webhook paused',
    description:
      'A webhook endpoint kept failing and was paused; no events are sent to it until it is resumed.',
    recipients: 'Users who manage webhooks (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // V1.1-3 (ED-108): a Slack or Teams channel paused itself after repeated failure
  'notification_channel.paused': {
    label: 'Slack or Teams channel paused',
    description:
      'Posting to a Slack or Teams channel kept failing and was paused; nothing is posted there until it is resumed.',
    recipients: 'Users who manage notifications (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M6-BILL-03 (ED-79): a card plan's renewal payment failed (or Razorpay halted the subscription): the grace runs
  'plan.payment_failed': {
    label: 'Plan payment failed',
    description:
      "The card payment of the organisation's plan failed; the plan keeps working for a grace period, then the Free limits apply.",
    recipients: 'Users who manage the organisation (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M6-BILL-03 (ED-81): a smaller plan keeps the audit log for less time; the shorter retention applies after a notice
  'plan.audit_retention_reduced': {
    label: 'Audit log retention reduced',
    description:
      "The organisation's plan keeps the audit log for less time; older entries are deleted after a notice period.",
    recipients: 'Users who manage the organisation (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M6-TOPS-03 (ED-81, amended 2026-12-10): the organisation stores more files than its plan includes; sent when it
  // first goes over, then at most monthly while it stays over
  'plan.storage_over_limit': {
    label: 'File storage over the plan',
    description:
      'The organisation stores more files than its plan includes. Nothing is deleted; new uploads are paused until it is under the limit. A reminder is sent at most once a month.',
    recipients: 'Users who manage the organisation (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M6-TOPS-05 (ED-94): the storage clean-up after 12 months over the plan, 30 and 7 days before (off by default)
  'plan.storage_cleanup_warning': {
    label: 'Oldest files to be removed',
    description:
      "The organisation has been over its plan's file storage for almost 12 months: on the day named, its oldest files are removed down to the limit. Sent 30 and 7 days before, with a full data export.",
    recipients: 'Users who manage the organisation (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M6-MOBL-02 (ED-80): a person deleted their own account ("Delete my account")
  'user.account_deleted': {
    label: 'Account deleted',
    description:
      'A person deleted their own account; their personal data is erased after a few days, and the items still checked out to them stay recorded.',
    recipients: 'Users who manage users (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // Review 2026-12-16 (M2): the person cancelled the deletion of their own account with the link in their mail
  'user.account_deletion_cancelled': {
    label: 'Account deletion cancelled',
    description:
      'A person cancelled the deletion of their own account with the link in their mail; their login works again (unless an Administrator disabled it).',
    recipients: 'Users who manage users (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // M6-TOPS-04 (ED-82): a member of the Axemtra team started a support session in the organisation
  'support.session_started': {
    label: 'Support session started',
    description:
      'Someone from the Axemtra team started a support session with the support access your organisation granted.',
    recipients: 'Users who manage the organisation (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  // V1.1-6 (ED-109): the receiver of a hand-over said it is not right
  'assignment.receipt_reported': {
    label: 'Hand-over reported as not right',
    description: 'The person who received an asset said the hand-over is not right.',
    recipients:
      'The user who checked it out and the users who manage the organisation (Administrators).',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: true },
  },
  'import.completed': {
    label: 'Import finished',
    description: 'An import you started has finished.',
    recipients: 'The user who ran the import.',
    roleConfigurable: false,
    defaults: { inApp: true, email: 'immediate', push: false },
  },
} as const satisfies Record<string, NotificationTypeDef>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;
export const NOTIFICATION_TYPE_KEYS = Object.keys(NOTIFICATION_TYPES) as NotificationType[];

export function isNotificationType(value: string): value is NotificationType {
  return Object.hasOwn(NOTIFICATION_TYPES, value);
}

export const typeDef = (type: string): NotificationTypeDef | undefined =>
  isNotificationType(type) ? NOTIFICATION_TYPES[type] : undefined;
