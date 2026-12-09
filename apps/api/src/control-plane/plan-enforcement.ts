import { Inject, Injectable } from '@nestjs/common';
import { ApiProblem } from '../platform/index.js';
import type { Tx } from '../tenancy/index.js';
import { ENTITLEMENT_SOURCE, type EntitlementSource, type Entitlements } from './entitlements.js';
import { type FeatureKey, type ModuleKey, PLANS } from './plans.js';

/** Where the web app shows the plans (the `upgrade_url` of a plan problem). */
export const UPGRADE_URL = '/settings/plan';

/**
 * Active assets (M6-BILL-02; plan 8.1 and decision 8: "retired/disposed assets don't count"): not archived, not
 * disposed, and not in a status of type `archived` (Retired). Consumables and accessory quantities are other tables
 * and never count. Counted under the caller's RLS context (the organisation's own rows only).
 */
export async function countActiveAssets(trx: Tx): Promise<number> {
  const [row] = await trx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n
      from app.asset a
      join app.status_label s on s.id = a.status_id
     where a.archived_at is null and a.disposed_on is null and s.state_type <> 'archived'`;
  return row?.n ?? 0;
}

export async function countUsers(trx: Tx): Promise<number> {
  const [row] = await trx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n from app.user_account where archived_at is null`;
  return row?.n ?? 0;
}

export async function countLicenses(trx: Tx): Promise<number> {
  const [row] = await trx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n from app.license where archived_at is null`;
  return row?.n ?? 0;
}

export interface PlanUsage {
  active_assets: number;
  users: number;
  licenses: number;
}

export async function planUsage(trx: Tx): Promise<PlanUsage> {
  return {
    active_assets: await countActiveAssets(trx),
    users: await countUsers(trx),
    licenses: await countLicenses(trx),
  };
}

type LimitType = 'assets' | 'users' | 'licenses';

const fmt = (n: number) => n.toLocaleString('en-GB');

/** `403 plan-limit-reached` (ED-77): what the plan allows, what is in use, where to upgrade. */
export function planLimitProblem(
  type: LimitType,
  limit: number,
  current: number,
  e: Pick<Entitlements, 'plan'>,
  adding = 1,
): ApiProblem {
  const sentence: Record<LimitType, string> = {
    assets: `Your plan allows ${fmt(limit)} active assets. Retire assets or upgrade.`,
    users: `Your plan allows ${fmt(limit)} users. Archive users you no longer need or upgrade.`,
    licenses: `Your plan allows ${fmt(limit)} software licences. Archive licences you no longer use or upgrade.`,
  };
  const detail =
    adding > 1 && current < limit
      ? `${sentence[type]} (${fmt(current)} in use; ${fmt(adding)} more do not fit.)`
      : sentence[type];
  return new ApiProblem({
    code: 'plan-limit-reached',
    detail,
    extensions: {
      limit_type: type,
      limit,
      current,
      plan: e.plan.key,
      upgrade_url: UPGRADE_URL,
    },
  });
}

const FEATURE_TEXT: Record<FeatureKey | ModuleKey, string> = {
  location_scoping: 'Limiting a person to a site',
  saml: 'SAML single sign-on',
  registry: 'The asset register',
  custody: 'Check-out and check-in',
  stocktake: 'Stocktakes',
  maintenance: 'Repairs and maintenance',
  imports: 'Imports',
  reports: 'Reports',
  api_access: 'API keys',
  integrations: 'Integrations and webhooks',
  audit_log: 'The audit log screen',
};

/** The cheapest plan that includes a feature or module (for the sentence of `plan-feature`). */
function firstPlanWith(key: FeatureKey | ModuleKey): string | null {
  for (const p of [PLANS.free, PLANS.starter, PLANS.pro, PLANS.enterprise]) {
    const has = key in p.features ? p.features[key as FeatureKey] : p.modules[key as ModuleKey];
    if (has) return p.name;
  }
  return null;
}

/** `403 plan-feature` (ED-77): the plan does not include a module or a feature. */
export function planFeatureProblem(
  key: FeatureKey | ModuleKey,
  e: Pick<Entitlements, 'plan'>,
): ApiProblem {
  const first = firstPlanWith(key);
  const tail = first && first !== 'Enterprise' ? ` It is available on ${first} and higher.` : '';
  return new ApiProblem({
    code: 'plan-feature',
    detail: `${FEATURE_TEXT[key]} is not included in the ${e.plan.name} plan.${tail}`,
    extensions: { feature: key, plan: e.plan.key, upgrade_url: UPGRADE_URL },
  });
}

/** Within this many of the asset limit, concurrent additions are serialised per organisation. */
const NEAR_LIMIT = 25;

/**
 * Where the plan's limits are enforced (M6-BILL-02, ED-77). Each check runs INSIDE the tenant transaction of the
 * write it guards, so a refused write leaves nothing behind. Only writes that ADD something are checked; reading,
 * exporting, checking in, retiring, disposing of and archiving never are (M4-LIC-02: never lock anybody out).
 */
@Injectable()
export class PlanEnforcement {
  constructor(@Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource) {}

  entitlements(tenantId: string, trx?: Tx): Promise<Entitlements> {
    return this.source.entitlementsFor(tenantId, trx);
  }

  /**
   * `adding` more active assets must fit the plan. Near the limit the organisation's additions take a transaction
   * lock first (`pg_advisory_xact_lock`, released at commit), so two writers cannot both take the last place.
   */
  async assertAssetCapacity(trx: Tx, tenantId: string, adding = 1): Promise<void> {
    if (adding <= 0) return;
    const e = await this.source.entitlementsFor(tenantId, trx);
    const limit = e.limits.assets;
    if (limit === null) return;
    let current = await countActiveAssets(trx);
    if (current + adding > limit - NEAR_LIMIT) {
      await trx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`plan-assets:${tenantId}`}, 0))`;
      current = await countActiveAssets(trx);
    }
    if (current + adding > limit) throw planLimitProblem('assets', limit, current, e, adding);
  }

  async assertUserCapacity(trx: Tx, tenantId: string, adding = 1): Promise<void> {
    const e = await this.source.entitlementsFor(tenantId, trx);
    const limit = e.limits.users;
    if (limit === null) return;
    const current = await countUsers(trx);
    if (current + adding > limit) throw planLimitProblem('users', limit, current, e, adding);
  }

  async assertLicenseCapacity(trx: Tx, tenantId: string, adding = 1): Promise<void> {
    const e = await this.source.entitlementsFor(tenantId, trx);
    const limit = e.limits.licenses;
    if (limit === null) return;
    const current = await countLicenses(trx);
    if (current + adding > limit) throw planLimitProblem('licenses', limit, current, e, adding);
  }

  async assertFeature(tenantId: string, feature: FeatureKey, trx?: Tx): Promise<void> {
    const e = await this.source.entitlementsFor(tenantId, trx);
    if (!e.features[feature]) throw planFeatureProblem(feature, e);
  }

  async assertModule(tenantId: string, module: ModuleKey): Promise<void> {
    const e = await this.source.entitlementsFor(tenantId);
    if (!e.modules[module]) throw planFeatureProblem(module, e);
  }
}
