import {
  type AddonKey,
  ADDON_KEYS,
  type FeatureKey,
  isPlanKey,
  MODULE_KEYS,
  type ModuleKey,
  type PaymentWay,
  type PlanKey,
  type PlanLimits,
  type PlanQuotas,
  PLANS,
} from './plans.js';

export { MODULE_KEYS, type ModuleKey } from './plans.js';

/** The plan an organisation is on (the one in force). */
export interface Plan {
  key: PlanKey;
  name: string;
}

/** The plan of an organisation without a plan row (founder decision 2026-12-09: no exemption, Free). */
export const DEFAULT_PLAN: Plan = { key: 'free', name: PLANS.free.name };

/**
 * An organisation's plan settings as stored in `identity.tenant_plan` (migration 0510): only what the tenant role may
 * read (the plan columns), never the note, the sign-up email or the provider reference.
 */
export interface TenantPlanRow {
  plan_key: string;
  payment: string;
  asset_limit: number | null;
  user_limit: number | null;
  addons: string[];
  contract_start: Date | null;
  contract_end: Date | null;
  grace_days: number | null;
  /** Operator override of the storage quota in bytes (migration 0600, ED-81); null or absent = the plan's own. */
  storage_limit_bytes?: bigint | number | null;
  /** Operator override of the audit retention maximum in months (ED-81); null or absent = the plan's own. */
  audit_retention_months?: number | null;
}

export interface Entitlements {
  tenantId: string;
  /** The plan in force (Free once a contract lapsed). */
  plan: Plan;
  /** The plan as set (differs from `plan` only when the contract lapsed). */
  configuredPlan: Plan;
  payment: PaymentWay;
  /** Whether the organisation has a plan row at all (false = Free by default). */
  hasPlanRow: boolean;
  modules: Record<ModuleKey, boolean>;
  features: Record<FeatureKey, boolean>;
  addons: AddonKey[];
  /** null = unlimited. */
  limits: PlanLimits;
  /** Storage, audit retention and job quotas (ED-81), with the operator's overrides. */
  quotas: PlanQuotas;
  /** API requests a minute of the plan; null = the server default. */
  apiRequestsPerMinute: number | null;
  contract: { start: string | null; end: string | null; graceEndsOn: string | null } | null;
  /** The contract ended and its grace runs (the plan still applies). */
  inGrace: boolean;
  /** The contract ended and its grace passed: the Free limits apply. */
  lapsed: boolean;
}

export interface EntitlementSource {
  /**
   * What the organisation's plan gives now. `trx`: an open transaction of the CALLER's pool that may read
   * `identity.tenant_plan` (a tenant transaction of the runtime role, which holds SELECT of the plan columns); without
   * it the source uses its own connection.
   */
  entitlementsFor(tenantId: string, trx?: PlanReader): Promise<Entitlements>;
  /** Forget a cached answer (after a change on this instance). */
  invalidate(tenantId: string): void;
}

/** Anything that can run the one tagged-template query of the plan row (a Prisma transaction or client). */
export interface PlanReader {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

export const ENTITLEMENT_SOURCE = Symbol('ENTITLEMENT_SOURCE');

const DAY_MS = 86_400_000;

const isoDate = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

/**
 * The pure rule (M6-BILL-02, M6-BILL-04, ED-77): what an organisation gets from its plan row (or none) at `now`.
 *  - no row: Free (founder decision 2026-12-09: no exemption; every organisation created before plans, by the CLI,
 *    the seed or the operator console, until an operator sets another plan);
 *  - the plan's definition (src/control-plane/plans.ts), its limits and its storage and audit-retention quotas
 *    replaced by the operator's overrides (ED-81), its features widened by the add-ons the plan takes;
 *  - a contract whose end (inclusive) plus the grace (`grace_days`, else `defaultGraceDays`) has passed: the Free
 *    limits and features (overrides and add-ons no longer apply), the plan key `free`; reads never change.
 * The same function serves every source of a plan (operator-invoiced, card checkout, Free sign-up): the parity test
 * matrix (M6-BILL-04) runs the same assertions against each.
 */
export function resolveEntitlements(
  tenantId: string,
  row: TenantPlanRow | null,
  now: Date,
  defaultGraceDays: number,
): Entitlements {
  if (!row || !isPlanKey(row.plan_key)) {
    const free = PLANS.free;
    return {
      tenantId,
      plan: DEFAULT_PLAN,
      configuredPlan: DEFAULT_PLAN,
      payment: 'none',
      hasPlanRow: false,
      modules: { ...free.modules },
      features: { ...free.features },
      addons: [],
      limits: { ...free.limits },
      quotas: { ...free.quotas },
      apiRequestsPerMinute: free.apiRequestsPerMinute,
      contract: null,
      inGrace: false,
      lapsed: false,
    };
  }
  const def = PLANS[row.plan_key];
  const configuredPlan: Plan = { key: def.key, name: def.name };
  const payment = (['card', 'invoiced', 'none'] as const).includes(row.payment as PaymentWay)
    ? (row.payment as PaymentWay)
    : 'none';
  let graceEndsOn: Date | null = null;
  let inGrace = false;
  let lapsed = false;
  if (row.contract_end) {
    const graceDays = row.grace_days ?? defaultGraceDays;
    // the end date is inclusive: the contract runs through that whole (UTC) day
    const endsAt = row.contract_end.getTime() + DAY_MS;
    graceEndsOn = new Date(row.contract_end.getTime() + graceDays * DAY_MS);
    const graceEndsAt = endsAt + graceDays * DAY_MS;
    if (now.getTime() >= graceEndsAt) lapsed = true;
    else if (now.getTime() >= endsAt) inGrace = true;
  }
  const contract =
    row.contract_start || row.contract_end
      ? {
          start: isoDate(row.contract_start),
          end: isoDate(row.contract_end),
          graceEndsOn: isoDate(graceEndsOn),
        }
      : null;
  if (lapsed) {
    const free = PLANS.free;
    return {
      tenantId,
      plan: { key: free.key, name: free.name },
      configuredPlan,
      payment,
      hasPlanRow: true,
      modules: { ...free.modules },
      features: { ...free.features },
      addons: [],
      limits: { ...free.limits },
      quotas: { ...free.quotas },
      apiRequestsPerMinute: free.apiRequestsPerMinute,
      contract,
      inGrace: false,
      lapsed: true,
    };
  }
  const addons = (row.addons ?? []).filter(
    (a): a is AddonKey =>
      (ADDON_KEYS as readonly string[]).includes(a) && def.addonsAllowed.includes(a as AddonKey),
  );
  const features = { ...def.features };
  for (const addon of addons) features[addon] = true;
  return {
    tenantId,
    plan: configuredPlan,
    configuredPlan,
    payment,
    hasPlanRow: true,
    modules: { ...def.modules },
    features,
    addons,
    limits: {
      assets: row.asset_limit ?? def.limits.assets,
      users: row.user_limit ?? def.limits.users,
      licenses: def.limits.licenses,
    },
    quotas: {
      ...def.quotas,
      storageBytes:
        row.storage_limit_bytes !== null && row.storage_limit_bytes !== undefined
          ? Number(row.storage_limit_bytes)
          : def.quotas.storageBytes,
      auditRetentionMonths: row.audit_retention_months ?? def.quotas.auditRetentionMonths,
    },
    apiRequestsPerMinute: def.apiRequestsPerMinute,
    contract,
    inGrace,
    lapsed: false,
  };
}

/** Stub for tests that need no database: every organisation on Free (as without a plan row). */
export class AllModulesOnEntitlementSource implements EntitlementSource {
  async entitlementsFor(tenantId: string): Promise<Entitlements> {
    return resolveEntitlements(tenantId, null, new Date(), 14);
  }

  invalidate(): void {}
}

/** Every module of the definition list (a convenience for callers that enumerate). */
export const ALL_MODULE_KEYS: readonly ModuleKey[] = MODULE_KEYS;
