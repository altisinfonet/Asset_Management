/**
 * What a full data export contains (M4-SHA-02, ED-63): every table of schema `app` is either EXPORTED (one CSV
 * and one JSON array in the archive, all of its columns but the ones excluded below) or NOT EXPORTED with a
 * reason. The e2e suite fails when a table is neither (a new table must be classified here before it ships), and
 * when an exported table has a column that looks like a secret.
 *
 * Columns that are never exported:
 *  - generated columns (lower-case search keys and the like: derived, they come back on import);
 *  - the columns named in `exclude` (storage internals);
 *  - any column whose name looks like a secret ({@link SECRET_COLUMN}), whatever the table: defence in depth, the
 *    exported tables have none today (passwords, MFA secrets, sessions, tokens and recovery codes live in schema
 *    `identity`, which is never exported).
 */

export interface KeyColumn {
  name: string;
  type: 'uuid' | 'text' | 'timestamptz';
}

export interface ExportedTable {
  /** File name in the archive (`data/<file>.csv`) and key in the JSON bundle. */
  file: string;
  /** Table in schema `app`. */
  table: string;
  /** What the rows are, for the README. */
  description: string;
  /** Unique, indexed key columns for keyset paging (default `id`). */
  key?: readonly KeyColumn[];
  /** Columns left out (beyond generated and secret-looking ones). */
  exclude?: readonly string[];
  /** The audit log is exported for a window only ({@link AUDIT_WINDOW_DAYS}). */
  window?: { column: string; days: number };
}

/** The audit log covers the last 365 days (older entries stay in the product; ED-63). */
export const AUDIT_WINDOW_DAYS = 365;

/** A column whose name suggests a credential is never exported, from any table. */
export const SECRET_COLUMN =
  /(password|secret|token|hash|recovery|credential|private_key|api_key|otp)/i;

const BY_TIME: readonly KeyColumn[] = [
  { name: 'at', type: 'timestamptz' },
  { name: 'id', type: 'uuid' },
];

/** In the order of the archive (and the README). */
export const EXPORTED_TABLES: readonly ExportedTable[] = [
  // ---- the organisation and its settings
  {
    file: 'organisation',
    table: 'tenant',
    description:
      'The organisation: name, base currency, plan, status and its settings (custody, files, MFA policy).',
  },
  {
    file: 'organisation_setup',
    table: 'tenant_onboarding',
    description:
      'The set-up guide and the activation dates (first asset, 100 assets, first labels).',
    key: [{ name: 'tenant_id', type: 'uuid' }],
  },
  {
    file: 'companies',
    table: 'company',
    description: 'The company record every location and asset belongs to.',
  },
  {
    file: 'custom_fields',
    table: 'custom_field_def',
    description: 'Custom fields: key, label, type, options, the category they apply to.',
  },
  {
    file: 'asset_tag_counters',
    table: 'asset_tag_counter',
    description: 'The next number of each asset-tag prefix.',
    key: [{ name: 'prefix', type: 'text' }],
  },
  { file: 'label_templates', table: 'label_template', description: 'Label sheet templates.' },
  {
    file: 'import_templates',
    table: 'import_template',
    description: 'Saved import column mappings.',
  },
  {
    file: 'notification_rules',
    table: 'notification_rule',
    description: 'Organisation notification rules (who gets which notification).',
  },
  {
    file: 'notification_preferences',
    table: 'notification_preference',
    description: "Each user's own notification choices (in the app, email, digest, phone).",
  },
  // ---- the catalogue
  {
    file: 'categories',
    table: 'category',
    description: 'Categories (with their asset-tag prefix).',
  },
  { file: 'manufacturers', table: 'manufacturer', description: 'Manufacturers.' },
  {
    file: 'models',
    table: 'asset_model',
    description: 'Models (category, manufacturer, minimum stock).',
  },
  { file: 'status_labels', table: 'status_label', description: 'Status labels.' },
  { file: 'vendors', table: 'vendor', description: 'Vendors and suppliers.' },
  { file: 'departments', table: 'department', description: 'Departments (with their manager).' },
  {
    file: 'locations',
    table: 'location',
    description: 'Locations; `parent_id` and `ancestor_ids` give the tree.',
  },
  // ---- people and accounts
  { file: 'people', table: 'person', description: 'People (employees, students, contractors).' },
  {
    file: 'users',
    table: 'user_account',
    description:
      'Login accounts: email, name, status, MFA on or off, last sign-in, when the Terms of Service and Privacy policy were accepted at sign-up and their version. No password, MFA secret, session or recovery code.',
  },
  { file: 'roles', table: 'role', description: 'Roles.' },
  {
    file: 'role_assignments',
    table: 'role_assignment',
    description: 'Which user holds which role, organisation-wide or for a location subtree.',
  },
  // ---- assets and what happens to them
  {
    file: 'assets',
    table: 'asset',
    description: 'Assets with every field; `custom_data` holds the custom field values by key.',
  },
  {
    file: 'asset_history',
    table: 'asset_history',
    description:
      'The history of every asset (created, changed, checked out and in, moved, labels printed...).',
    key: BY_TIME,
  },
  { file: 'asset_receipts', table: 'asset_receipt', description: 'Receipts of assets into stock.' },
  { file: 'transfers', table: 'transfer', description: 'Moves of assets between locations.' },
  {
    file: 'assignments',
    table: 'assignment',
    description:
      'Custody: every check-out and check-in of assets and accessories (to a person, a location or an asset), loans included.',
  },
  { file: 'loaner_pools', table: 'loaner_pool', description: 'Loaner pools.' },
  {
    file: 'loaner_pool_members',
    table: 'loaner_pool_member',
    description: 'The assets of each loaner pool.',
    key: [{ name: 'asset_id', type: 'uuid' }],
  },
  { file: 'repairs', table: 'maintenance_record', description: 'Repairs and maintenance records.' },
  { file: 'accessories', table: 'accessory', description: 'Accessories.' },
  { file: 'consumables', table: 'consumable', description: 'Consumables.' },
  {
    file: 'stock_movements',
    table: 'stock_movement',
    description: 'Every stock change of accessories and consumables.',
  },
  {
    file: 'licenses',
    table: 'license',
    description:
      'Software licences: product, publisher, vendor, seats, order, purchase, expiry. The licence keys are NOT exported (encrypted; reveal them in the product, ED-66).',
    exclude: ['key_secret'],
  },
  {
    file: 'license_seats',
    table: 'license_seat',
    description:
      'Licence seats: who (a person or an asset) held a seat of which licence, from when to when.',
  },
  {
    file: 'external_refs',
    table: 'external_ref',
    description:
      'Where imported records came from (ED-71): source instance, object type and Snipe-IT id -> record type and id.',
  },
  { file: 'stocktakes', table: 'stocktake', description: 'Stocktakes.' },
  {
    file: 'stocktake_items',
    table: 'stocktake_item',
    description: 'The counted items of every stocktake.',
  },
  {
    file: 'saved_views',
    table: 'saved_view',
    description: 'Saved list views (filters, columns, sharing).',
  },
  {
    file: 'attachments',
    table: 'attachment',
    description:
      'Files and pictures: name, type, size, checksum, what they belong to; `file` is the path of the original in this archive (empty when the file is not included).',
    exclude: ['storage_key', 'thumb_key', 'etag'],
  },
  {
    file: 'support_requests',
    table: 'support_request',
    description:
      'Messages sent to the Axemtra team from Help and support (ED-83): who, when, the reference, the category and the message (an erased person\'s message reads "[Message erased]").',
  },
  {
    file: 'audit_log',
    table: 'audit_log',
    description: `The audit log of the last ${AUDIT_WINDOW_DAYS} days (who did what, when, from where).`,
    key: BY_TIME,
    window: { column: 'at', days: AUDIT_WINDOW_DAYS },
  },
];

/** Tables of schema `app` that are deliberately not in the archive, with the reason (README, ED-63). */
export const NOT_EXPORTED: Readonly<Record<string, string>> = {
  api_key: 'API keys are credentials; create new keys in the new system.',
  invitation: 'Pending invitations carry sign-in tokens; invite the people again.',
  idempotency_key: 'Request replay records (internal, kept 24 hours).',
  mail_outbox: 'Emails waiting to be sent; they can contain sign-in links.',
  outbox_event: 'Internal event queue.',
  notification: 'The in-app notification inbox (messages about the data, not data).',
  notification_delivery: 'Delivery records of notifications.',
  loan_alert: 'Overdue and due-soon alert state, computed again from the loans.',
  asset_model_stock_alert: 'Low-stock alert state, computed again from the stock.',
  export_job: 'CSV exports of lists (files deleted after 24 hours).',
  data_export: 'Full data exports, this one included.',
  import_job: 'Import runs; the imported records themselves are exported.',
  import_row: 'The cells of imported files, kept only for 30 days after an import.',
  label_batch: 'Rendered label PDFs (deleted after a few days); print them again from the assets.',
  expiry_alert: 'Licence expiry and warranty alert state, computed again from the dates.',
  daily_job_run: 'When the daily mails ran for each local day (internal, ED-84).',
  integration_connection:
    'Connections to outside systems (an address and an ENCRYPTED credential, never exported; ED-71). Connect again in the new system.',
  snipeit_run:
    'Snipe-IT import runs (progress and counts); the imported records themselves are exported.',
  snipeit_record: 'Snipe-IT objects staged by a running import, deleted when the run ends.',
  webhook_endpoint:
    'Webhook endpoints (an address and an ENCRYPTED signing secret, never exported; ED-74). Add them again in the new system.',
  webhook_delivery:
    'The webhook delivery log (copies of events already sent, kept a few months; ED-74).',
  notification_channel:
    'Slack and Microsoft Teams channels (a name and an ENCRYPTED link, never exported; ED-108). Add them again in the new system.',
  notification_channel_item:
    "Alerts waiting for a channel's morning summary (copies of notifications, kept 30 days; ED-108).",
  notification_channel_post:
    'Messages posted to Slack or Teams (copies of notifications, kept 30 days; ED-108).',
  plan_usage:
    'Usage counters of the plan (bytes of stored files, the audit retention in force), counted again from the data (ED-81).',
  support_grant:
    'Support access granted to the Axemtra team (ED-82); every grant, revocation and expiry is also in the audit log.',
  support_session:
    'Support sessions of the Axemtra team (ED-82); who looked, when and what they did is also in the audit log.',
  push_device:
    'Phones registered for notifications: an ENCRYPTED push token bound to one sign-in, never exported (ED-95). Turn notifications on again in the new system.',
  push_message:
    'Phone notifications waiting to be sent or sent (copies of notifications, kept 7 days; ED-95).',
  push_ticket: "Expo's receipts of sent phone notifications (internal, kept a day; ED-95).",
  person_erasure:
    'Erasures of people an Administrator asked for, waiting for the scheduler (minutes; 0.8.5); the request and the erasure are in the audit log.',
};

/** Columns of every table that are always left out besides the generated ones. */
export function excludedColumns(spec: ExportedTable, columns: readonly ColumnInfo[]): Set<string> {
  const out = new Set(spec.exclude ?? []);
  for (const c of columns) {
    if (c.generated || SECRET_COLUMN.test(c.name)) out.add(c.name);
  }
  return out;
}

export interface ColumnInfo {
  name: string;
  generated: boolean;
}

/** An identifier that may be interpolated into SQL (catalogue entries only; checked again before use). */
export const SAFE_IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
