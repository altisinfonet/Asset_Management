import { Inject, Injectable, Optional } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ApiProblem } from '../platform/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import { ENTITLEMENT_SOURCE, type EntitlementSource, type Entitlements } from './entitlements.js';
import { type FeatureKey, GB, type ModuleKey, PLANS } from './plans.js';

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

/**
 * When the organisation went over its active-asset limit, worked out from the data (no state to keep): the creation
 * time of the active asset at place `limit + 1` in creation order, or null when it is not over. Retiring assets
 * back under the limit ends it; going over again starts a new period. (Restoring an old archived asset counts from
 * that asset's creation, which can only shorten a soft-limit period, never lengthen it.)
 */
export async function assetsOverLimitSince(trx: Tx, limit: number): Promise<Date | null> {
  const rows = await trx.$queryRaw<Array<{ at: Date }>>`
    select a.created_at as at
      from app.asset a
      join app.status_label s on s.id = a.status_id
     where a.archived_at is null and a.disposed_on is null and s.state_type <> 'archived'
     order by a.created_at, a.id
     offset ${limit} limit 1`;
  return rows[0]?.at ?? null;
}

/**
 * The soft asset limit of a paid card plan (ED-77 founder question 3, built with the payment provider, ED-79): a
 * Starter or Pro organisation paid by card (not in a grace period, not lapsed) may go over its active-asset limit for
 * `days` days, up to `ceiling` active assets, before adding is refused like on every other plan. Free and invoiced
 * plans, and `PLAN_SOFT_LIMIT_DAYS=0`, keep the hard limit. Pure.
 */
export function softAssetLimit(
  e: Pick<Entitlements, 'payment' | 'plan' | 'inGrace' | 'lapsed' | 'limits'>,
  settings: { days: number; percent: number },
): { ceiling: number; days: number } | null {
  const limit = e.limits.assets;
  if (limit === null || settings.days <= 0 || settings.percent <= 0) return null;
  if (e.payment !== 'card' || e.inGrace || e.lapsed) return null;
  if (e.plan.key !== 'starter' && e.plan.key !== 'pro') return null;
  return { ceiling: limit + Math.floor((limit * settings.percent) / 100), days: settings.days };
}

/** The end (exclusive) of a soft-limit period that started at `since`. */
export const softLimitEndsAt = (since: Date, days: number): Date =>
  new Date(since.getTime() + days * 86_400_000);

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
  /** Bytes of stored files (ED-81). */
  storage_bytes: number;
}

export async function planUsage(trx: Tx): Promise<PlanUsage> {
  return {
    active_assets: await countActiveAssets(trx),
    users: await countUsers(trx),
    licenses: await countLicenses(trx),
    storage_bytes: await storageInUse(trx),
  };
}

// ------------------------------------------------------------------------------- stored files (ED-81)

/** The organisation's row of `app.plan_usage` (under the caller's RLS context). */
const USAGE_ROW = Prisma.sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

/** The bytes of the organisation's stored files counted from the attachment rows (the trigger's own rule). */
async function sumStoredBytes(trx: Tx): Promise<number> {
  const [row] = await trx.$queryRaw<Array<{ n: bigint | number | null }>>`
    select coalesce(sum(app.attachment_stored_bytes(size_bytes, scan_status, purged_at)), 0)::bigint as n
      from app.attachment`;
  return Number(row?.n ?? 0);
}

/**
 * Recounts the organisation's stored bytes from its attachment rows and writes the counter (`app.plan_usage`, the
 * daily `plan.limits-check` job and the first upload after migration 0600). The counter row is locked FIRST and the
 * rows summed after, in a later statement: an upload that already counted its file has committed by then (it held the
 * lock), and one that has not yet waits for this transaction and adds its file afterwards; nothing is counted twice or
 * lost. Returns the counter before (null without a row) and after.
 */
export async function recountStorage(trx: Tx): Promise<{ before: number | null; after: number }> {
  const before = await lockUsageRow(trx);
  const after = await sumStoredBytes(trx);
  await trx.$executeRaw`
    update app.plan_usage set storage_bytes = ${after}, storage_reconciled_at = now(), updated_at = now()
     where tenant_id = ${USAGE_ROW}`;
  return { before: before.existed ? before.bytes : null, after };
}

/** Creates the organisation's usage row when missing and locks it until the transaction ends. */
async function lockUsageRow(
  trx: Tx,
): Promise<{ bytes: number; reconciled: boolean; existed: boolean }> {
  const inserted = await trx.$queryRaw<Array<{ tenant_id: string }>>`
    insert into app.plan_usage (tenant_id) values (${USAGE_ROW})
    on conflict (tenant_id) do nothing
    returning tenant_id::text as tenant_id`;
  const [row] = await trx.$queryRaw<
    Array<{ storage_bytes: bigint | number; storage_reconciled_at: Date | null }>
  >`select storage_bytes, storage_reconciled_at from app.plan_usage for update`;
  return {
    bytes: Number(row?.storage_bytes ?? 0),
    reconciled: (row?.storage_reconciled_at ?? null) !== null,
    existed: inserted.length === 0,
  };
}

/**
 * The bytes of stored files in use now, for the screens (no lock, no write): the counter once it was ever recounted,
 * else the sum of the rows.
 */
export async function storageInUse(trx: Tx): Promise<number> {
  const rows = await trx.$queryRaw<
    Array<{ storage_bytes: bigint | number; storage_reconciled_at: Date | null }>
  >`select storage_bytes, storage_reconciled_at from app.plan_usage`;
  const row = rows[0];
  if (row && row.storage_reconciled_at) return Number(row.storage_bytes);
  return sumStoredBytes(trx);
}

/** "1 GB", "10 GB", "512 MB", "1.5 GB": sizes as the screens and problems say them (binary units). */
export function formatBytes(n: number): string {
  const MB = 1024 ** 2;
  const trim = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, ''));
  if (n >= GB) return `${trim(Math.round((n / GB) * 10) / 10)} GB`;
  if (n >= MB) return `${trim(Math.round((n / MB) * 10) / 10)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

/**
 * `403 storage-limit-reached` (ED-81): the plan's storage is full. Downloads, deleting files and exports always work;
 * only a new upload is refused.
 */
export function storageLimitProblem(
  limit: number,
  current: number,
  adding: number,
  e: Pick<Entitlements, 'plan'>,
): ApiProblem {
  return new ApiProblem({
    code: 'storage-limit-reached',
    detail: `Your plan includes ${formatBytes(limit)} of files. Delete files or upgrade. (${formatBytes(current)} in use; this file needs ${formatBytes(adding)}.)`,
    extensions: {
      limit_type: 'storage',
      limit,
      current,
      plan: e.plan.key,
      upgrade_url: UPGRADE_URL,
    },
  });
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
  chat_alerts: 'Slack and Microsoft Teams alerts',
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
  private readonly soft: { days: number; percent: number };

  constructor(
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Optional() @Inject(APP_CONFIG) config?: AppConfig,
  ) {
    this.soft = {
      days: config?.PLAN_SOFT_LIMIT_DAYS ?? 30,
      percent: config?.PLAN_SOFT_LIMIT_PERCENT ?? 20,
    };
  }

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
    if (current + adding <= limit) return;
    // the soft limit of a paid card plan: over the limit for a while, up to the ceiling
    const soft = softAssetLimit(e, this.soft);
    if (soft && current + adding <= soft.ceiling) {
      const since = current > limit ? await assetsOverLimitSince(trx, limit) : null;
      if (!since || softLimitEndsAt(since, soft.days).getTime() > Date.now()) return;
    }
    throw planLimitProblem('assets', limit, current, e, adding);
  }

  /**
   * How many of `adding` new active assets one transaction may create without each counting the organisation's
   * active assets again (the importer's batch of up to IMPORT_BATCH_ROWS rows): all of them when the plan has no asset
   * limit, or when all of them leave the organisation more than NEAR_LIMIT below it (where `assertAssetCapacity`
   * passes without the lock); otherwise none, and near the limit every asset checks itself, under the lock, as before.
   * Counting per asset made an import quadratic: one count of the organisation's assets (about 150 ms at 50,000) per
   * row, so a 1,000-row step outlived its transaction (AUDIT B.92).
   */
  async clearedAssetCapacity(trx: Tx, tenantId: string, adding: number): Promise<number> {
    if (adding <= 0) return 0;
    const e = await this.source.entitlementsFor(tenantId, trx);
    if (e.limits.assets === null) return adding;
    const current = await countActiveAssets(trx);
    return current + adding <= e.limits.assets - NEAR_LIMIT ? adding : 0;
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

  /**
   * A new upload of `adding` bytes must fit the plan's storage (ED-81). Takes the organisation's usage row lock (the
   * counter's trigger takes it anyway for the rest of the transaction), recounts a counter that never was, then
   * compares. Never called for a download, a delete or an export.
   */
  async assertStorageCapacity(trx: Tx, tenantId: string, adding: number): Promise<void> {
    if (adding <= 0) return;
    const e = await this.source.entitlementsFor(tenantId, trx);
    const limit = e.quotas.storageBytes;
    if (limit === null) return;
    const usage = await lockUsageRow(trx);
    let current = usage.bytes;
    if (!usage.reconciled) current = (await recountStorage(trx)).after;
    if (current + adding > limit) throw storageLimitProblem(limit, current, adding, e);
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
