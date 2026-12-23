/**
 * The plan definitions (M6-BILL-02, ED-77): the ONE place in the code that says what each plan includes. From the
 * plan docs (docs/02_product_plan.md 8.2, docs/PRODUCT-V1-V2-V3.md "Plans"): flat tiers by ACTIVE assets, unlimited
 * users, the full API and webhooks on every plan, no add-ons for core asset tracking. Where the docs do not say which
 * feature is in which plan, the choice is a founder question in ED-77 (built as recommended).
 *
 * What an organisation gets is its plan's definition here, changed by what the operator set for it (limit overrides
 * and add-ons in `identity.tenant_plan`), and the Free limits once its contract ended and the grace passed. There is no
 * exemption (founder decision 2026-12-09): an organisation without a plan row is on Free.
 */
export const MODULE_KEYS = [
  'registry',
  'custody',
  'stocktake',
  'maintenance',
  'imports',
  'reports',
  'api_access',
  'integrations',
  'audit_log',
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

/** Features that are not a whole module (a plan gives them or not). */
export const FEATURE_KEYS = ['location_scoping', 'saml', 'chat_alerts'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export const PLAN_KEYS = ['free', 'starter', 'pro', 'enterprise'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

/** Plans a person can buy with a card (self-service checkout). Enterprise is always set by an operator. */
export const CARD_PLAN_KEYS = ['starter', 'pro'] as const;
export type CardPlanKey = (typeof CARD_PLAN_KEYS)[number];

export const PAYMENT_WAYS = ['card', 'invoiced', 'none'] as const;
export type PaymentWay = (typeof PAYMENT_WAYS)[number];

export const ADDON_KEYS = ['saml'] as const;
export type AddonKey = (typeof ADDON_KEYS)[number];

export interface PlanLimits {
  /** Active assets (retired, disposed and archived ones never count); null = unlimited. */
  assets: number | null;
  /** Login accounts not archived; null = unlimited (every plan of the docs: "unlimited users"). */
  users: number | null;
  /** Software licence records not archived; null = unlimited. */
  licenses: number | null;
}

/** One gibibyte, the unit of the storage quotas ("1 GB" on the screens). */
export const GB = 1024 ** 3;

/**
 * The plan's quotas besides the counted limits (M6-TOPS-03, M6-BILL-03; ED-81). Generous on purpose: normal use never
 * meets them; they stop one organisation from filling the disks or the job queues of every other one.
 */
export interface PlanQuotas {
  /**
   * Bytes of stored files: attachments, photos and import files (list exports, label sheets and full data-export
   * archives never count: they expire). At the limit new uploads are refused (`403 storage-limit-reached`); reading,
   * downloading and deleting files never are. `null` = no limit.
   */
  storageBytes: number | null;
  /** The longest the audit log is kept, in whole months; the organisation may choose less (ED-73), never more. */
  auditRetentionMonths: number;
  /** Imports worked on at the same time (analysis, dry run, commit). */
  concurrentImports: number;
  /** List exports waiting or being written at the same time, for the whole organisation. */
  concurrentExports: number;
  /** Data rows one import file may hold. */
  importRows: number;
}

export interface PlanDefinition {
  key: PlanKey;
  name: string;
  /**
   * The list price shown on the screens, once the founder has set prices (F-23). `null` until then: no price is
   * ever shown or invented (the plan docs hold only a hypothesis to validate with design partners).
   */
  price: string | null;
  limits: PlanLimits;
  modules: Record<ModuleKey, boolean>;
  /** Features included in the plan itself. */
  features: Record<FeatureKey, boolean>;
  /** Add-ons the operator may switch on for this plan (`saml` on Pro; included on Enterprise). */
  addonsAllowed: readonly AddonKey[];
  /** Storage, audit retention and job quotas (ED-81); an operator may override storage and retention. */
  quotas: PlanQuotas;
  /** API requests a minute (ED-75); null = by agreement: the organisation's own limit, else RATE_LIMIT_PER_MINUTE. */
  apiRequestsPerMinute: number | null;
  /** What the plan includes, in plain words, for the billing page (one line each). */
  includes: readonly string[];
  /**
   * Limits, price and terms are agreed with us (Enterprise): the billing page says "Contact us" and offers no
   * checkout. The numbers above are the starting point of the agreement.
   */
  byAgreement: boolean;
}

const ALL_MODULES = Object.fromEntries(MODULE_KEYS.map((k) => [k, true])) as Record<
  ModuleKey,
  boolean
>;

const CORE = [
  'Register, custom fields, locations, check-out, labels and the phone app',
  'Stocktakes, loans and repairs',
  'CSV import and the Snipe-IT importer',
  'Reports and the audit log',
  'REST API and webhooks',
  'Unlimited users',
] as const;

/** The plan table. Change a plan here and only here. */
export const PLANS: Readonly<Record<PlanKey, PlanDefinition>> = {
  free: {
    key: 'free',
    name: 'Free',
    price: null,
    limits: { assets: 250, users: null, licenses: 25 },
    modules: ALL_MODULES,
    features: { location_scoping: false, saml: false, chat_alerts: false },
    addonsAllowed: [],
    quotas: {
      storageBytes: 1 * GB,
      auditRetentionMonths: 1,
      concurrentImports: 1,
      concurrentExports: 3,
      importRows: 5_000,
    },
    apiRequestsPerMinute: 60,
    includes: [
      'Up to 250 active assets',
      ...CORE,
      'Up to 25 software licences',
      '1 GB of files and photos',
      'Audit log kept for 1 month',
      'API: 60 requests a minute',
    ],
    byAgreement: false,
  },
  starter: {
    key: 'starter',
    name: 'Starter',
    price: null,
    limits: { assets: 500, users: null, licenses: null },
    modules: ALL_MODULES,
    features: { location_scoping: true, saml: false, chat_alerts: true },
    addonsAllowed: [],
    quotas: {
      storageBytes: 10 * GB,
      auditRetentionMonths: 12,
      concurrentImports: 2,
      concurrentExports: 5,
      importRows: 25_000,
    },
    apiRequestsPerMinute: 120,
    includes: [
      'Up to 500 active assets',
      ...CORE,
      'Unlimited software licences',
      'Limit a person to a site (location scoping)',
      'Slack and Microsoft Teams alerts',
      '10 GB of files and photos',
      'Audit log kept for 12 months',
      'API: 120 requests a minute',
    ],
    byAgreement: false,
  },
  pro: {
    key: 'pro',
    name: 'Pro',
    price: null,
    limits: { assets: 2500, users: null, licenses: null },
    modules: ALL_MODULES,
    features: { location_scoping: true, saml: false, chat_alerts: true },
    addonsAllowed: ['saml'],
    quotas: {
      storageBytes: 50 * GB,
      auditRetentionMonths: 36,
      concurrentImports: 3,
      concurrentExports: 8,
      importRows: 100_000,
    },
    apiRequestsPerMinute: 600,
    includes: [
      'Up to 2,500 active assets',
      ...CORE,
      'Unlimited software licences',
      'Limit a person to a site (location scoping)',
      'Slack and Microsoft Teams alerts',
      'SAML single sign-on as a paid add-on (coming soon)',
      '50 GB of files and photos',
      'Audit log kept for 36 months',
      'API: 600 requests a minute',
    ],
    byAgreement: false,
  },
  enterprise: {
    key: 'enterprise',
    name: 'Enterprise',
    price: null,
    limits: { assets: 10000, users: null, licenses: null },
    modules: ALL_MODULES,
    features: { location_scoping: true, saml: true, chat_alerts: true },
    addonsAllowed: ['saml'],
    // by agreement: an operator sets the agreed storage and audit retention (the Plan action); these are the start
    quotas: {
      storageBytes: 250 * GB,
      auditRetentionMonths: 36,
      concurrentImports: 4,
      concurrentExports: 12,
      importRows: 100_000,
    },
    // by agreement: the organisation's own limit (`cli tenant:api-limit`), else the server default
    apiRequestsPerMinute: null,
    includes: [
      '10,000 active assets or more, by agreement',
      ...CORE,
      'Unlimited software licences',
      'Limit a person to a site (location scoping)',
      'Slack and Microsoft Teams alerts',
      'SAML single sign-on included (coming soon)',
      'Files and photos by agreement (250 GB to start)',
      'Audit log kept for 36 months, or as agreed',
      'Named contact and onboarding',
      'API rate by agreement',
    ],
    byAgreement: true,
  },
};

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === 'string' && (PLAN_KEYS as readonly string[]).includes(value);
}

/** Share of a limit from which the screens warn (M4-LIC-02: a warning at 90 %). */
export const WARNING_SHARE = 0.9;

/** The audit retention choices the screens offer, in months (ED-73). */
export const AUDIT_RETENTION_CHOICES = [1, 3, 6, 12, 24, 36] as const;

/** The cheapest plan whose audit retention reaches `months` (for "Available on Pro"), or null. */
export function firstPlanKeepingAudit(months: number): PlanDefinition | null {
  for (const key of PLAN_KEYS) {
    if (PLANS[key].quotas.auditRetentionMonths >= months) return PLANS[key];
  }
  return null;
}
