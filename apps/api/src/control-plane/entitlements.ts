/**
 * Entitlements stub (M1-TEN-07). Plans and licences are enforced behind this interface later
 * (cloud billing, self-hosted licence file); for now every module is on for every tenant.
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

/** The plan an organisation is on. No billing before M6: every Cloud beta organisation is on `beta`. */
export interface Plan {
  key: string;
  name: string;
}

/** Placeholder plan of the stub (plan decision 29: invite-only beta, no billing until M6). */
export const BETA_PLAN: Plan = { key: 'beta', name: 'Beta' };

export interface Entitlements {
  tenantId: string;
  plan: Plan;
  modules: Record<ModuleKey, boolean>;
  /** null = unlimited. */
  limits: { assets: number | null; users: number | null };
}

export interface EntitlementSource {
  entitlementsFor(tenantId: string): Promise<Entitlements>;
}

export const ENTITLEMENT_SOURCE = Symbol('ENTITLEMENT_SOURCE');

/** Stub: all modules on, no limits. */
export class AllModulesOnEntitlementSource implements EntitlementSource {
  async entitlementsFor(tenantId: string): Promise<Entitlements> {
    return {
      tenantId,
      plan: BETA_PLAN,
      modules: Object.fromEntries(MODULE_KEYS.map((k) => [k, true])) as Record<ModuleKey, boolean>,
      limits: { assets: null, users: null },
    };
  }
}
